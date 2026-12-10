"""
流水线接口请求与响应 Pydantic 数据契约（严格对齐 Learna S4 contentRegions 规范）
"""

from typing import List, Optional
from pydantic import BaseModel, Field


class ContentRegion(BaseModel):
    """单题内部的局部内容区域（对齐 S4 多区域题目契约）"""
    region_type: str = Field(..., description="区域类型: stem(题干) / illustration_and_answer(图与作答) / full(全量题面)")
    box: List[int] = Field(..., description="绝对像素坐标 [x1, y1, x2, y2]")


class CropItem(BaseModel):
    """切片图像数据"""
    region_type: str = Field(..., description="区域类型")
    crop_image_base64: str = Field(..., description="JPEG/PNG 格式 Base64 编码字符串")


class QuestionSegment(BaseModel):
    """独立切题单元"""
    id: str = Field(..., description="题目稳定标识 (如 10, 14(1), 15)")
    label: str = Field(..., description="题号显示文本")
    type: str = Field(..., description="题目类别: single_choice / calculation / composite_cross_column 等")
    is_composite: bool = Field(False, description="是否为跨栏或多区域复合题")
    content_regions: List[ContentRegion] = Field(..., description="构成该题目的所有几何区域列表")
    crops: Optional[List[CropItem]] = Field(default=None, description="已裁切好的纯净小图切片")


class PipelineTiming(BaseModel):
    """各阶段耗时统计（毫秒）"""
    preprocess_ms: int = Field(0, description="判向与粗裁耗时")
    dewarp_ms: int = Field(0, description="3D 展开耗时")
    deskew_ms: int = Field(0, description="正交回正耗时")
    enhance_ms: int = Field(0, description="出版级外观增强耗时")
    ocr_ms: int = Field(0, description="RapidOCR 锚点检测耗时")
    segment_ms: int = Field(0, description="正交切题与聚类耗时")
    total_ms: int = Field(0, description="总耗时")


class PageInfo(BaseModel):
    """页面几何与底图信息"""
    width: int = Field(..., description="图像宽度")
    height: int = Field(..., description="图像高度")
    divider_x: Optional[int] = Field(None, description="中央竖直分栏线 X 坐标")
    enhanced_image_base64: Optional[str] = Field(None, description="增强矫正后的全页高清图 Base64")


class PipelineResponse(BaseModel):
    """端到端完整响应体"""
    code: int = Field(200, description="业务状态码")
    message: str = Field("success", description="状态描述")
    timing: PipelineTiming = Field(..., description="性能分段耗时")
    page_info: PageInfo = Field(..., description="页面几何与增强图信息")
    preview_image_base64: Optional[str] = Field(None, description="带彩色边框与上浮 Badge 的对标预览图")
    questions: List[QuestionSegment] = Field(..., description="切分出的独立题目单元列表")
