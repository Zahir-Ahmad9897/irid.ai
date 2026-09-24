"""Framework-free errors raised by services; mapped to HTTP in main.py."""


class DomainError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail
