#!/usr/bin/env python3
"""Select the next iOS build from live ASC results, at least 23."""
import re
import sys

def choose(store: str, testflight: str) -> int:
    values = [value.strip() for value in (store, testflight)]
    if any(not re.fullmatch(r"0|[1-9][0-9]{0,8}", value) for value in values):
        raise ValueError("App Store Connect did not return numeric build numbers; stop before signing")
    result = max(23, *(int(value)+1 for value in values))
    if result > 999999999:
        raise ValueError("Build number out of range")
    return result

if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: choose_ios_build_number.py STORE TESTFLIGHT")
    print(choose(sys.argv[1], sys.argv[2]))
