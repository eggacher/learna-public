"""DocRes 外观增强：模型常驻，复现已验证的单页推理参数。"""

from pathlib import Path

import cv2
import numpy as np
import torch

from ..third_party.docres.restormer_arch import Restormer


def appearance_prompt(image: np.ndarray) -> np.ndarray:
    """构造与历史 DocRes 外观任务一致的局部归一化提示图。"""
    height, width = image.shape[:2]
    resized = cv2.resize(image, (1024, 1024))
    planes = []
    for plane in cv2.split(resized):
        background = cv2.medianBlur(cv2.dilate(plane, np.ones((7, 7), np.uint8)), 21)
        difference = 255 - cv2.absdiff(plane, background)
        normalized = cv2.normalize(difference, None, 0, 255, cv2.NORM_MINMAX, cv2.CV_8UC1)
        planes.append(normalized)
    return cv2.resize(cv2.merge(planes), (width, height))


class DocResEngine:
    """每个进程加载一次权重；外部负责 GPU 并发控制。"""

    def __init__(self, checkpoint: Path, device: str = 'cuda', max_size: int = 1200):
        if max_size <= 0 or max_size % 8:
            raise ValueError('DocRes 最大尺寸必须为正且能被 8 整除')
        self.device = torch.device(device)
        self.max_size = max_size
        self.model = Restormer(
            inp_channels=6, out_channels=3, dim=48, num_blocks=[2, 3, 3, 4],
            num_refinement_blocks=4, heads=[1, 2, 4, 8], ffn_expansion_factor=2.66,
            bias=False, LayerNorm_type='WithBias', dual_pixel_task=True,
        )
        checkpoint_data = torch.load(checkpoint, map_location='cpu', weights_only=True)
        model_state = checkpoint_data['model_state']
        # 原检查点由 DataParallel 保存，去除模块前缀后载入单模型。
        normalized_state = {key.removeprefix('module.'): value for key, value in model_state.items()}
        self.model.load_state_dict(normalized_state, strict=True)
        self.model.to(self.device).eval()
        if self.device.type == 'cuda':
            self.model.half()

    def enhance(self, image: np.ndarray) -> np.ndarray:
        height, width = image.shape[:2]
        prompt = appearance_prompt(image)
        model_input = np.concatenate((image, prompt), axis=-1)
        padding_height = padding_width = 0
        if max(height, width) < self.max_size:
            padding_height = (-height) % 8
            padding_width = (-width) % 8
            model_input = cv2.copyMakeBorder(
                model_input, padding_height, 0, padding_width, 0, cv2.BORDER_REPLICATE,
            )
        else:
            model_input = cv2.resize(model_input, (self.max_size, self.max_size))
        tensor = torch.from_numpy((model_input / 255.0).transpose(2, 0, 1)).unsqueeze(0)
        tensor = tensor.to(self.device, dtype=torch.float16 if self.device.type == 'cuda' else torch.float32)
        with torch.inference_mode():
            prediction = self.model(tensor).clamp(0, 1)[0].permute(1, 2, 0).cpu().numpy()
        prediction = (prediction * 255).astype(np.uint8)
        if max(height, width) < self.max_size:
            return prediction[padding_height:, padding_width:]

        # 保留历史实现的全分辨率光照恢复路径，避免下采样后笔画变糊。
        prediction[prediction == 0] = 1
        shadow_map = cv2.resize(image, (self.max_size, self.max_size)).astype(float) / prediction.astype(float)
        shadow_map = cv2.resize(shadow_map, (width, height))
        shadow_map[shadow_map == 0] = 0.00001
        return np.clip(image.astype(float) / shadow_map, 0, 255).astype(np.uint8)
