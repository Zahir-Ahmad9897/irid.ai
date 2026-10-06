"""Periodic privacy retention worker."""

import asyncio
import logging
import os

from src.retention import purge_expired_records

logger = logging.getLogger(__name__)


async def retention_worker() -> None:
    interval = max(300, int(os.getenv("RETENTION_PURGE_INTERVAL_SECONDS", "3600")))
    while True:
        try:
            result = await asyncio.to_thread(purge_expired_records)
            logger.info("Retention purge completed: %s", result)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Retention purge failed; will retry")
        await asyncio.sleep(interval)
