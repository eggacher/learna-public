"""
服务全局配置（环境变量与运行时参数）
"""

import os
from pathlib import Path

# 基础目录
BASE_DIR = Path(__file__).resolve().parent.parent

# 服务监听配置
HOST: str = os.getenv("HOST", "0.0.0.0")
PORT: int = int(os.getenv("PORT", "8000"))
DEBUG: bool = os.getenv("DEBUG", "false").lower() == "true"

# 硬件设备配置
DEVICE: str = os.getenv("DEVICE", "cuda" if os.getenv("CUDA_VISIBLE_DEVICES") != "" else "cpu")
MAX_CONCURRENT_REQUESTS: int = int(os.getenv("MAX_CONCURRENT_REQUESTS", "2"))

# 权重路径配置
WEIGHTS_DIR: Path = Path(os.getenv("WEIGHTS_DIR", str(BASE_DIR / "weights")))
DOCRES_CHECKPOINT_PATH: Path = WEIGHTS_DIR / "docres" / "docres.pkl"
UVDOC_MODEL_NAME: str = os.getenv("UVDOC_MODEL_NAME", "UVDoc")

# 增强与切题核心算法参数
# DocRes 光照场下采样分辨率（防止 2000px 大图引发显存 OOM）
DOCRES_MAX_SIZE: int = int(os.getenv("DOCRES_MAX_SIZE", "1200"))

# 安全裁切 Padding 系数（高度/宽度的 3.5%）
SAFE_CROP_PADDING_RATIO: float = float(os.getenv("SAFE_CROP_PADDING_RATIO", "0.035"))

# 连通域外接矩形呼吸内衬（像素）
BOX_COMFORT_PADDING: int = int(os.getenv("BOX_COMFORT_PADDING", "8"))
