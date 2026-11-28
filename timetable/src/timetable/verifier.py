"""CLI wrapper for the production hard-constraint validator."""
import json
import sys

from timetable.home_priority import prepare_snapshot
from timetable.validator import validate_solution


def verify(in_file, out_file):
    with open(in_file) as source:
        input_data = prepare_snapshot(json.load(source))
    with open(out_file) as source:
        output_data = json.load(source)

    violations = validate_solution(input_data, output_data)
    if violations:
        print('VERIFIER FAILED:')
        for violation in violations:
            print(violation)
        return False
    print('VERIFIER PASSED: generated draft satisfies the hard-constraint contract.')
    return True


if __name__ == '__main__':
    raise SystemExit(0 if verify(sys.argv[1], sys.argv[2]) else 1)
