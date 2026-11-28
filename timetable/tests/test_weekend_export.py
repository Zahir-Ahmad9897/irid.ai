from io import BytesIO

from openpyxl import load_workbook
from timetable.excel_export import build_timetable_excel


def test_sunday_session_is_present_in_both_excel_views():
    snapshot = {'config': {'working_days': ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']}}
    sessions = [{'day': 6, 'course': 'Weekend Lab', 'teacher': 'Instructor', 'start_tick': 0, 'length': 2}]
    workbook = load_workbook(BytesIO(build_timetable_excel(snapshot, sessions)))
    for sheet in workbook.worksheets[:2]:
        rows = list(sheet.values)
        assert any('Sunday' in row and any('Weekend Lab' in str(cell) for cell in row) for row in rows)
