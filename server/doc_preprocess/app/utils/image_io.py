"""
图像输入输出与 Base64 编解码辅助函数
"""

import base64
import io
from typing import List
import cv2
import numpy as np
from PIL import Image


def bytes_to_cv2(image_bytes: bytes) -> np.ndarray:
    """将二进制图片数据解码为 OpenCV BGR 格式"""
    nparr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("无法解码输入的图片字节流，格式可能不合法或已损坏")
    return img


def cv2_to_base64(img: np.ndarray, ext: str = ".png", quality: int = 95) -> str:
    """将 OpenCV 图像转为带 data:image 前缀的 Base64 字符串"""
    if ext.lower() in [".jpg", ".jpeg"]:
        params = [int(cv2.IMWRITE_JPEG_QUALITY), quality]
        mime = "image/jpeg"
    else:
        params = [int(cv2.IMWRITE_PNG_COMPRESSION), 3]
        mime = "image/png"

    success, buffer = cv2.imencode(ext, img, params)
    if not success:
        raise RuntimeError("OpenCV 图像编码为字节流失败")

    b64_str = base64.b64encode(buffer).decode("utf-8")
    return f"data:{mime};base64,{b64_str}"


def pil_to_base64(img: Image.Image, format_name: str = "PNG") -> str:
    """将 PIL 图像转为带 data:image 前缀的 Base64 字符串"""
    buffer = io.BytesIO()
    img.save(buffer, format=format_name)
    b64_str = base64.b64encode(buffer.getvalue()).decode("utf-8")
    mime = "image/png" if format_name.upper() == "PNG" else "image/jpeg"
    return f"data:{mime};base64,{b64_str}"


def crop_box(img: np.ndarray, box: List[int]) -> np.ndarray:
    """
    根据 [x1, y1, x2, y2] 安全裁切图像
    """
    h, w = img.shape[:2]
    x1, y1, x2, y2 = box
    x1 = max(0, min(w - 1, int(x1)))
    y1 = max(0, min(h - 1, int(y1)))
    x2 = max(x1 + 1, min(w, int(x2)))
    y2 = max(y1 + 1, min(h, int(y2)))
    return img[y1:y2, x1:x2].copy()
