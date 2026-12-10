import ast
import inspect

import pytest
from pydantic import ValidationError

from app.schemas.usage import TokenCounts
from app.services import pricing


@pytest.mark.parametrize("i,o,ir,orr,expected", [
    (120, 380, 2_500_000, 10_000_000, 4_100), (1, 0, 2_500_000, 10_000_000, 3),
    (1, 0, 500_000, 0, 1), (1, 0, 499_999, 0, 0), (0, 5_000_000, 2_500_000, 10_000_000, 50_000_000),
])
def test_pricing_known_answers(i, o, ir, orr, expected):
    assert pricing.usage_cost(i, o, ir, orr) == expected


def test_pricing_has_no_fractional_arithmetic():
    tree = ast.parse(inspect.getsource(pricing))
    assert not any(isinstance(node, ast.Div) or isinstance(node, ast.Constant) and isinstance(node.value, float)
                   or isinstance(node, ast.Name) and node.id in {"float", "Decimal"} for node in ast.walk(tree))


@pytest.mark.parametrize("i,o", [(0, 0), (-1, 0), (0, 1_000_001), (True, 0), (0, "2")])
def test_only_integer_token_counts_within_range(i, o):
    with pytest.raises(ValidationError):
        TokenCounts(input_tokens=i, output_tokens=o)
