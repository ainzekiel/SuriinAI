"""Serve one FP32 model instance behind the host's HTTPS proxy."""
import os
from waitress import serve
from app import app, nlp_engine
from bridge_runtime import ensure_bridge_running

if __name__ == '__main__':
    if nlp_engine is None:
        raise SystemExit('Startup stopped: the configured ONNX model could not load.')
    ensure_bridge_running()
    serve(app, host=os.getenv('FLASK_HOST', '0.0.0.0'), port=int(os.getenv('PORT', '5000')))
