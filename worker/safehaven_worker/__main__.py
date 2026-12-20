import sys

from .main import main

# python -m safehaven_worker [edge|cloud]  (no mode: the monolith worker)
sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "all"))
