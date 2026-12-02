"""Flatten FastAPI routes for contract tests.

FastAPI 0.16x keeps included routers as `_IncludedRouter` entries in
`app.routes`; their endpoints are reachable through `effective_route_contexts()`.
Older versions list every route directly. Both expose path, endpoint, methods
and dependant, which is all the security contract tests need.
"""


def flat_routes(app):
    for route in app.routes:
        contexts = getattr(route, "effective_route_contexts", None)
        if callable(contexts):
            yield from contexts()
        else:
            yield route
