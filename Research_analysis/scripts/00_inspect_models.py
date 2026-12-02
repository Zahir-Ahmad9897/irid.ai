"""Evidence for what each model's precision label really means (op census).

    python scripts/00_inspect_models.py
"""
import _common  # noqa: F401

from fqa import models, paths, quant, report

census = {}
for name, spec in models.load_registry().items():
    path = spec.resolved()
    if not path.is_file():
        print(f"skip {name}: {path} not found")
        continue
    census[name] = {"precision_label": spec.precision, **quant.op_census(path)}
    c = census[name]
    print(f"{name:18s} {c['file_mb']:8.1f} MB  float Conv={c['conv_float']:3d}  "
          f"integer ops={c['integer_ops']}  int8 params={c['int8_param_fraction']:.1%}")
report.save_json(census, paths.results_dir("models") / "op_census.json")
