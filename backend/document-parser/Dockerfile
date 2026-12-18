FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils tesseract-ocr tesseract-ocr-por tesseract-ocr-eng tesseract-ocr-osd && rm -rf /var/lib/apt/lists/*
WORKDIR /parser
RUN npm install --ignore-scripts --omit=dev csv-parse@5.6.0 cheerio@1.0.0 exceljs@4.4.0
COPY parse.cjs .
USER node
ENV OMP_THREAD_LIMIT=1
ENTRYPOINT ["node","--max-old-space-size=192","parse.cjs"]
