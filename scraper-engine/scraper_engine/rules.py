"""Minimal, strict YAML reader for scraper-engine/stall_rules.yaml.

Only the subset used by the scraper is supported: mappings, sequences, quoted
plain scalars, inline lists/maps, booleans, integers and comments. No dependency
so the zero-VPS runners stay light.
"""

from __future__ import annotations

import re
from typing import Any

_INLINE_MAP_RE = re.compile(r"\{(.*)\}")
_INLINE_LIST_RE = re.compile(r"\[(.*)\]")
_QUOTED_RE = re.compile(r"^([\"'])(.*)\1$", re.S)


class RulesError(ValueError):
    pass


def _strip_comment(line: str) -> str:
    in_double = False
    in_single = False
    for index, char in enumerate(line):
        if char == '"' and not in_single:
            in_double = not in_double
        elif char == "'" and not in_double:
            in_single = not in_single
        elif char == "#" and not in_double and not in_single:
            if index == 0 or line[index - 1] in " \t":
                return line[:index]
    return line


def _parse_scalar(raw: str) -> Any:
    value = raw.strip()
    if not value:
        return None
    quoted = _QUOTED_RE.match(value)
    if quoted:
        return quoted.group(2)
    if value.startswith("{") and value.endswith("}"):
        inner = value[1:-1].strip()
        if not inner:
            return {}
        result: dict[str, Any] = {}
        for part in _split_top(inner):
            if ":" not in part:
                raise RulesError(f"Invalid inline map entry: {part!r}")
            key, _, val = part.partition(":")
            result[_parse_scalar(key)] = _parse_scalar(val)
        return result
    if value.startswith("[") and value.endswith("]"):
        inner = value[1:-1].strip()
        if not inner:
            return []
        return [_parse_scalar(part) for part in _split_top(inner)]
    lowered = value.lower()
    if lowered in {"true", "false"}:
        return lowered == "true"
    if lowered in {"null", "~"}:
        return None
    if re.fullmatch(r"-?\d+", value):
        return int(value)
    if re.fullmatch(r"-?\d+\.\d+", value):
        return float(value)
    return value


def _split_top(value: str) -> list[str]:
    parts: list[str] = []
    current: list[str] = []
    depth = 0
    in_double = False
    in_single = False
    for char in value:
        if char == '"' and not in_single:
            in_double = not in_double
        elif char == "'" and not in_double:
            in_single = not in_single
        elif char in "[{" and not in_double and not in_single:
            depth += 1
        elif char in "]}" and not in_double and not in_single:
            depth -= 1
        if char == "," and depth == 0 and not in_double and not in_single:
            parts.append("".join(current).strip())
            current = []
        else:
            current.append(char)
    if current:
        parts.append("".join(current).strip())
    return parts


def _parse_block(lines: list[tuple[int, str]], index: int) -> tuple[Any, int]:
    if index >= len(lines):
        return None, index
    indent, content = lines[index]
    if content.startswith("- "):
        return _parse_sequence(lines, index)
    return _parse_mapping(lines, index)


def _parse_mapping(lines: list[tuple[int, str]], index: int) -> tuple[dict[str, Any], int]:
    result: dict[str, Any] = {}
    base_indent = lines[index][0]
    while index < len(lines):
        indent, content = lines[index]
        if indent < base_indent:
            break
        if indent > base_indent:
            raise RulesError(f"Unexpected indentation at: {content!r}")
        if content.startswith("- "):
            break
        key, sep, rest = content.partition(":")
        if not sep:
            raise RulesError(f"Expected 'key: value' at: {content!r}")
        key = _parse_scalar(key.strip())
        rest = rest.strip()
        if rest:
            result[key] = _parse_scalar(rest)
            index += 1
            continue
        # Nested block or empty value.
        if index + 1 < len(lines) and lines[index + 1][0] > indent:
            index += 1
            result[key], index = _parse_block(lines, index)
        else:
            result[key] = None
            index += 1
    return result, index


def _parse_sequence(lines: list[tuple[int, str]], index: int) -> tuple[list[Any], int]:
    result: list[Any] = []
    base_indent = lines[index][0]
    while index < len(lines):
        indent, content = lines[index]
        if indent < base_indent:
            break
        if indent > base_indent or not content.startswith("- "):
            break
        item = content[2:].strip()
        index += 1
        if not item:
            if index < len(lines) and lines[index][0] > base_indent:
                item, index = _parse_block(lines, index)
            else:
                item = None
        elif item.startswith("{") or item.startswith("["):
            item = _parse_scalar(item)
        elif ":" in item and not item.startswith(('"', "'")):
            # Inline map in a sequence: "- key: value" (possibly nested).
            head, _, rest = item.partition(":")
            item_map: dict[str, Any] = {_parse_scalar(head.strip()): _parse_scalar(rest.strip())}
            if index < len(lines) and lines[index][0] > base_indent:
                nested, index = _parse_block(lines, index)
                if isinstance(nested, dict):
                    item_map.update(nested)
            item = item_map
        else:
            item = _parse_scalar(item)
        result.append(item)
    return result, index


def load_rules(path: str) -> dict[str, Any]:
    """Parse the stall rules file, raising RulesError with the line number on failure."""
    with open(path, encoding="utf-8") as handle:
        raw_lines = handle.read().splitlines()

    lines: list[tuple[int, str]] = []
    for number, raw in enumerate(raw_lines, start=1):
        cleaned = _strip_comment(raw).rstrip()
        if not cleaned.strip() or cleaned.strip() in {"---", "..."}:
            continue
        indent = len(cleaned) - len(cleaned.lstrip(" "))
        lines.append((indent, cleaned.strip()))

    if not lines:
        raise RulesError(f"{path}: empty rules file")

    data, index = _parse_block(lines, 0)
    if index != len(lines):
        raise RulesError(f"{path}: {index + 1}: unparsed content: {lines[index][1]!r}")
    if not isinstance(data, dict):
        raise RulesError(f"{path}: root must be a mapping")
    return data