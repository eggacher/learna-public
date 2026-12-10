"""使用真实模型重复调用增强接口，记录延迟和显存，不保存用户图片。"""

import argparse
import os
from pathlib import Path
import sys
import time

import torch
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def main() -> None:
    parser = argparse.ArgumentParser(description='检查图像预览服务的连续请求')
    parser.add_argument('--image', type=Path, required=True)
    parser.add_argument('--uvdoc-dir', type=Path, required=True)
    parser.add_argument('--docres-checkpoint', type=Path, required=True)
    parser.add_argument('--count', type=int, default=20)
    args = parser.parse_args()
    if args.count <= 0:
        raise ValueError('请求次数必须为正')
    # 测试专用令牌只存在于当前进程，不作为部署凭据。
    os.environ['DOC_SERVICE_TOKEN'] = 'benchmark-token'
    os.environ['UVDOC_MODEL_DIR'] = str(args.uvdoc_dir)
    os.environ['DOCRES_CHECKPOINT_PATH'] = str(args.docres_checkpoint)
    os.environ['DOC_DEVICE'] = 'cuda'
    from app.main import app

    image = args.image.read_bytes()
    allocated = []
    with TestClient(app) as client:
        for index in range(args.count):
            started = time.monotonic()
            response = client.post(
                '/api/v1/enhance', headers={'X-Service-Token': 'benchmark-token'},
                files={'file': ('page.jpg', image, 'image/jpeg')},
            )
            response.raise_for_status()
            if response.json().get('status') != 'needs-review':
                raise ValueError('预览接口未返回待复核状态')
            torch.cuda.synchronize()
            current = torch.cuda.memory_allocated() / 1024 ** 2
            reserved = torch.cuda.memory_reserved() / 1024 ** 2
            allocated.append(current)
            print(f'第 {index + 1} 次：{time.monotonic() - started:.2f} 秒，分配显存 {current:.0f} MiB，保留显存 {reserved:.0f} MiB', flush=True)
    print(
        f'请求后分配显存范围 {min(allocated):.0f}–{max(allocated):.0f} MiB，'
        f'峰值 {torch.cuda.max_memory_allocated() / 1024 ** 2:.0f} MiB', flush=True,
    )


if __name__ == '__main__':
    main()
