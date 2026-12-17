#!/bin/sh
# Lambda Web Adapter start script (the function handler). Dependencies are in ./deps.
export PYTHONPATH="$LAMBDA_TASK_ROOT/deps:$LAMBDA_TASK_ROOT:$LAMBDA_RUNTIME_DIR"  # runtime dir = boto3
exec python -m uvicorn services.agent.app:app --host 0.0.0.0 --port "${PORT:-8080}" --no-access-log
