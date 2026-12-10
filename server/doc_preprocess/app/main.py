"""内部图像预览服务入口；启动时加载模型，结果仍需复核。"""

from contextlib import asynccontextmanager
import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import JSONResponse
import numpy as np

from .enhance_api import router as enhancement_router
from .segment_api import router as segmentation_router


@asynccontextmanager
async def lifespan(application: FastAPI):
    token = os.getenv('DOC_SERVICE_TOKEN', '')
    uvdoc_path = os.getenv('UVDOC_MODEL_DIR', '')
    docres_path = os.getenv('DOCRES_CHECKPOINT_PATH', '')
    orientation_path = os.getenv('DOC_ORIENTATION_MODEL_PATH', '')
    device = os.getenv('DOC_DEVICE', 'cuda')
    if not token or not uvdoc_path or not docres_path or not orientation_path:
        raise RuntimeError('必须配置图像服务凭据、UVDoc、DocRes 与文档方向模型路径')
    # 导入放在启动阶段，使配置缺失或依赖缺失都明确阻止服务就绪。
    from .core.docres_engine import DocResEngine
    from .core.ocr_engine import OcrEngine
    from .core.orientation import DocumentOrientationModel
    from .core.uvdoc_engine import UvDocEngine

    ocr = OcrEngine()
    uvdoc = UvDocEngine(Path(uvdoc_path), device)
    docres = DocResEngine(Path(docres_path), device)
    orientation = DocumentOrientationModel(Path(orientation_path))
    # 启动时先执行小图推理；模型未真正工作前不对外报告就绪。
    warmup_image = np.full((256, 256, 3), 255, dtype=np.uint8)
    docres.enhance(uvdoc.dewarp(warmup_image))
    ocr.detect(warmup_image)
    orientation.decide(warmup_image)
    application.state.service_token = token
    application.state.ocr_engine = ocr
    application.state.uvdoc_engine = uvdoc
    application.state.docres_engine = docres
    application.state.orientation_engine = orientation
    yield


app = FastAPI(title='Learna 图像处理预览服务', lifespan=lifespan)
app.include_router(enhancement_router)
app.include_router(segmentation_router)


@app.get('/health/live')
async def live() -> dict[str, str]:
    return {'status': 'ok'}


@app.get('/health/ready')
async def ready() -> JSONResponse:
    names = ('ocr_engine', 'uvdoc_engine', 'docres_engine', 'orientation_engine')
    loaded = all(getattr(app.state, name, None) is not None for name in names)
    return JSONResponse({'status': 'ready' if loaded else 'not-ready'}, status_code=200 if loaded else 503)
