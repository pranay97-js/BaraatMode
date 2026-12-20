# AWS Lambda Python 3.12 image for API Lambda (local dev uses host Uvicorn + SOLVER_MODE=in-process)
FROM public.ecr.aws/lambda/python:3.12
COPY requirements.txt .
RUN python -m pip install --no-cache-dir -r requirements.txt
COPY shared/ ./shared/
COPY fixtures/ ./fixtures/
COPY api/ ./api/
CMD ["api.app.handler"]
