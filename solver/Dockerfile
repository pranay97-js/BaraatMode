# Build from the repository root with -f solver/Dockerfile
FROM public.ecr.aws/lambda/python:3.12
COPY solver/requirements.txt .
RUN python -m pip install --no-cache-dir -r requirements.txt
COPY shared/__init__.py shared/models.py shared/clocks.py shared/travel.py shared/validator.py ./shared/
COPY solver/__init__.py solver/smoke.py solver/handler.py ./solver/
CMD ["solver.handler.handler"]
