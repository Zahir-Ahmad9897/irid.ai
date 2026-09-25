"""Queries for tenant-scoped identity deletion events."""

def deletion_audit_query(organization_id: str):
    if not organization_id:
        raise ValueError("Organization scope is required.")
    return (
        """SELECT id, occurred_at AS timestamp, action, target_id,
                  COALESCE(after_values->>'name', target_id) AS target
             FROM tenant_audit_events_scoped
            WHERE organization_id=%s AND action='DELETE_IDENTITY'
            ORDER BY occurred_at DESC LIMIT 100""",
        (organization_id,),
    )
