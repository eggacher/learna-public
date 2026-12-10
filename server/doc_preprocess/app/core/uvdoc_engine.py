"""PyTorch UVDoc 文档展平；模型文件从本地目录加载。"""

from pathlib import Path

import cv2
import numpy as np
from PIL import Image
import torch
from transformers import AutoImageProcessor, AutoModel


class UvDocEngine:
    """模型在进程中常驻，坐标与输出图保持同一画布尺寸。"""

    def __init__(self, model_dir: Path, device: str = 'cuda') -> None:
        self.device = torch.device(device)
        self.processor = AutoImageProcessor.from_pretrained(str(model_dir), local_files_only=True)
        self.model = AutoModel.from_pretrained(str(model_dir), local_files_only=True).to(self.device).eval()

    def dewarp(self, image: np.ndarray) -> np.ndarray:
        """输入和输出均为 BGR；推理时保留原始尺寸。"""
        rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
        inputs = self.processor(images=Image.fromarray(rgb), return_tensors='pt').to(self.device)
        with torch.inference_mode():
            output = self.model(**inputs)
            images = self.processor.post_process_document_rectification(
                output.last_hidden_state, inputs['original_images'],
            )
        rectified = images[0]['images'].cpu().numpy()
        if rectified.shape != image.shape or rectified.dtype != np.uint8:
            raise ValueError('UVDoc 返回图像尺寸或格式不符合输入')
        # 当前 Transformers 的输出经实测仍为 RGB；转回 OpenCV 的 BGR 避免红蓝笔迹互换。
        return cv2.cvtColor(rectified, cv2.COLOR_RGB2BGR)
