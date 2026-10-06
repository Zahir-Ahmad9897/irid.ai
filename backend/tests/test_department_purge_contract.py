from pathlib import Path


def test_department_purge_is_tenant_scoped_and_vectors_are_deleted_first():
    source = (Path(__file__).resolve().parents[1] / "api/services/department_purge.py").read_text(encoding="utf-8")
    vector_call = source.index("delete_department(request[\"organization_id\"], request[\"department_id\"])")
    relational_call = source.index("_purge_relational(request[\"id\"]")
    assert vector_call < relational_call
    assert "DELETE FROM departments WHERE id=%s AND organization_id=%s" in source
    assert "status='failed'" in source


def test_vector_store_department_delete_combines_tenant_and_department_filters():
    source = (Path(__file__).resolve().parents[1] / "src/vector_store.py").read_text(encoding="utf-8")
    start = source.rindex("def delete_department")
    method = source[start:source.index("def delete_identity_reference", start)]
    assert "self._tenant_filter" in method
    assert 'key="department_id"' in method
