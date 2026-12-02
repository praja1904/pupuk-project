FROM python:3.12-alpine
WORKDIR /app
COPY services/allocation-service/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/allocation-service/app.py .
EXPOSE 3002
CMD ["python", "app.py"]
