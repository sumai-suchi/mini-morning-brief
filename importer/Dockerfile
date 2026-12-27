FROM python:3.12-slim
WORKDIR /app
COPY importer/requirements.txt importer/requirements.txt
RUN pip install --no-cache-dir -r importer/requirements.txt
COPY importer importer
COPY data data
CMD ["python", "importer/import_market_data.py", "--file", "data/sheet-data.csv"]
