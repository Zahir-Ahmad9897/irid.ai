"""SSMS edge node: camera -> SCRFD -> track -> quality gate -> aligned crops -> central.

Video and full frames never leave the node; only aligned 112x112 face crops
(and, for attendance cameras, a small 256x256 context crop) are sent.
"""
__version__ = "0.1.0"
