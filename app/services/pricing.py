"""The single rounding point: half up, once per ledger entry."""


def usage_cost(input_tokens: int, output_tokens: int, input_rate: int, output_rate: int) -> int:
    return (input_tokens * input_rate + output_tokens * output_rate + 500_000) // 1_000_000
