# LibreOffice 文档转换容器（S13）：Word/扫描件不可直接抽文本，先转 PDF 再进 OCR/文本层管线。
# 独立小镜像（node:20-slim + libreoffice-writer + 中文字体），不装进服务镜像——九服务共用
# 一个 Dockerfile，装进去每个镜像都胖 400MB。
FROM node:20-slim

# libreoffice-writer 够转 doc/docx→pdf；noto 字体必须有，缺中文字体的转换会出豆腐块。
RUN apt-get update \
  && apt-get install -y --no-install-recommends libreoffice-writer fonts-noto-cjk \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# compose 的 build context 是仓库根，这里必须带全相对路径（曾因裸 server.js 构建失败）
COPY server/infra/office/server.js .
ENV OFFICE_PORT=3110 \
    OFFICE_TMP=/tmp/office
EXPOSE 3110
CMD ["node", "server.js"]
