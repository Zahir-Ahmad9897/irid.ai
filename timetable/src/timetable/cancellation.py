"""Cooperative cancellation shared by all CP-SAT phases of one job."""
from contextlib import contextmanager
from contextvars import ContextVar
from threading import Event, Thread

probe = ContextVar("timetable_cancel_probe", default=None)


class GenerationStopped(Exception):
    pass


@contextmanager
def interruptible(solver):
    check = probe.get()
    if check is None:
        yield
        return
    if check():
        raise GenerationStopped()
    done, stopped = Event(), Event()

    def monitor():
        while not done.wait(0.5):
            if check():
                stopped.set()
                solver.StopSearch()
                return

    thread = Thread(target=monitor, daemon=True)
    thread.start()
    try:
        yield
    finally:
        done.set()
        thread.join()
    if stopped.is_set() or check():
        raise GenerationStopped()
