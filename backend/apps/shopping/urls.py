from django.urls import path

from .suite import PlanSendView, PlansView

# Per le altre app della suite, con un token d'app di cornhub (ADR 0033).
urlpatterns = [
    path("suite/plans", PlansView.as_view(), name="suite-plans"),
    path("suite/plans/<uuid:pk>/send", PlanSendView.as_view(), name="suite-plan-send"),
]
