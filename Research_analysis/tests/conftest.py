import os
import sys
import tempfile
from pathlib import Path

# Isolate generated files before fqa.paths is imported.
os.environ["FQA_WORK"] = tempfile.mkdtemp(prefix="fqa_test_")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
