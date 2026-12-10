"""职责：用四方向文档分类模型判定页面朝向，判定不可靠时拒绝自动旋正。

为什么不用宽高比：横版拍摄不等于需要旋转，竖版也可能被横拍；历史上
"宽 > 高 × 1.15 就逆时针 90°" 把横向照片转成了倒置页（图 8 回归样张）。

为什么用领先幅度而不是绝对分数：实测正确页面在正确方向上的分数多在
0.86～0.93、领先第二名 0.55～0.90；而空白页 0.256、纯图形页 0.419 时四类
分数几乎无差别（领先 0.001～0.039）。绝对阈值会误杀「分数低但正确」的
真实页（实测一页真实作业正确方向仅 0.73），领先幅度能把两者分开。
"""

from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

LABELS = (0, 90, 180, 270)
INPUT_SIZE = 224
RESIZE_SHORT = 256
_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)
# 正确页面实测最低领先幅度 0.55，内容过少的页面最高 0.04，故取 0.3 留两倍余量。
# 该值是少量真实样张上的试验参数，待真实使用统计复核后调整。
MIN_MARGIN = 0.3


@dataclass(frozen=True)
class OrientationDecision:
    """方向判定结论；label 即模型给出的顺时针偏移，correction 是旋正所需的顺时针角度。"""

    label: int
    correction: int
    score: float
    margin: float
    decided: bool


class OrientationUncertainError(ValueError):
    """方向判定不可靠：不旋正、不出报告，由调用方提示重拍或重试。"""


def preprocess_for_orientation(image: np.ndarray) -> np.ndarray:
    """短边缩到 256、居中裁 224、按 ImageNet 均值方差归一，输出 1×3×224×224。"""
    height, width = image.shape[:2]
    if height <= 0 or width <= 0:
        raise ValueError('方向判定输入图尺寸无效')
    scale = RESIZE_SHORT / min(height, width)
    target=(max(1,int(round(width*scale))),max(1,int(round(height*scale))))
    resized=cv2.resize(image,target,interpolation=cv2.INTER_LINEAR)
    created_height, created_width = resized.shape[:2]
    top = (created_height - INPUT_SIZE) // 2
    left = (created_width - INPUT_SIZE) // 2
    patch = cv2.cvtColor(resized[top:top + INPUT_SIZE, left:left + INPUT_SIZE], cv2.COLOR_BGR2RGB)
    # 先除以 255 再减均值：与模型 inference.yml 的 scale=1/255 顺序一致。
    normalized = (patch.astype(np.float32) / 255 - _MEAN) / _STD
    return np.transpose(normalized, (2, 0, 1))[None, :, :, :]


def rotate_by_correction(image: np.ndarray, correction: int) -> np.ndarray:
    """按纠正角度顺时针旋转；0 度原样返回，避免无谓像素重采样。"""
    if correction == 0:
        return image
    if correction == 90:
        return cv2.rotate(image, cv2.ROTATE_90_CLOCKWISE)
    if correction == 180:
        return cv2.rotate(image, cv2.ROTATE_180)
    if correction == 270:
        return cv2.rotate(image, cv2.ROTATE_90_COUNTERCLOCKWISE)
    raise ValueError('纠正角度必须是 0/90/180/270')


class DocumentOrientationModel:
    """模型常驻 CPU 推理；调用方负责并发控制。"""

    def __init__(self, model_path: Path, session: object | None = None) -> None:
        # 权重不进仓库与镜像，缺失时直接阻止服务就绪，避免静默退回按宽高比旋转。
        if session is None:
            if not model_path.exists():
                raise FileNotFoundError(f'文档方向模型不存在：{model_path}')
            import onnxruntime

            session = onnxruntime.InferenceSession(str(model_path), providers=['CPUExecutionProvider'])
        self._session = session
        self._input_name = session.get_inputs()[0].name

    def decide(self, image: np.ndarray) -> OrientationDecision:
        scores = self._predict(image)
        order = np.argsort(scores)[::-1]
        best, second = int(order[0]), int(order[1])
        score = float(scores[best])
        margin = score - float(scores[second])
        label = LABELS[best]
        # 实测：把画面顺时针转 90° 后标签由 270 变 0，故标签就是顺时针偏移，纠正角取反向。
        correction = (360 - label) % 360
        return OrientationDecision(
            label=label, correction=correction, score=score, margin=margin,
            decided=margin >= MIN_MARGIN,
        )

    def _predict(self, image: np.ndarray) -> np.ndarray:
        tensor = preprocess_for_orientation(image)
        outputs = self._session.run(None, {self._input_name: tensor})
        scores = np.asarray(outputs[0], dtype=np.float32).reshape(-1)
        if scores.shape != (len(LABELS),) or not np.isfinite(scores).all():
            raise ValueError('方向模型输出无效')
        return scores
