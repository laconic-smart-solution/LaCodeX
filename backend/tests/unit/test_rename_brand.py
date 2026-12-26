from copy import deepcopy

from sqlalchemy import create_engine, insert, select

from app.billing.pricing import DEFAULTS, rename_brand
from app.models.pricing import PricingSection


def test_saved_pricing_text_gets_the_new_name_and_keeps_admin_edits():
    table = PricingSection.__table__
    page = deepcopy(DEFAULTS["page"]) | {
        "eyebrow": "Laconic AI Workspace", "brand": "Laconic", "headline": "My own headline",
        "intro": "Try Laconic AI today", "footer_left": "© 2026 Laconic · AI Workspace",
    }
    with create_engine("sqlite://").begin() as connection:
        table.create(connection)
        connection.execute(insert(table).values(section="page", content=page))
        connection.execute(insert(table).values(section="plans", content=DEFAULTS["plans"]))
        for _ in range(2):  # running it again changes nothing
            rename_brand(connection)
        saved = dict(connection.execute(select(table.c.section, table.c.content)).all())
    assert saved["page"] == DEFAULTS["page"] | {"headline": "My own headline", "intro": "Try V Ai today"}
    assert saved["plans"] == DEFAULTS["plans"]
