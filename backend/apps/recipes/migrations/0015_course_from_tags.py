"""La portata delle ricette di prima, dedotta dai tag che le importazioni
mettevano ("primi", "dolci", ...). Quelle senza un tag riconosciuto restano
"senza portata": si sistemano a mano, e il filtro le trova (ADR 0034)."""

from django.db import migrations

# Tag (minuscolo) -> portata. Al plurale e al singolare, italiano e inglese.
TAG_COURSES = {
    "antipasto": "starter",
    "antipasti": "starter",
    "starter": "starter",
    "starters": "starter",
    "appetizer": "starter",
    "primo": "first",
    "primi": "first",
    "primi piatti": "first",
    "pasta": "first",
    "risotto": "first",
    "secondo": "main",
    "secondi": "main",
    "secondi piatti": "main",
    "main": "main",
    "main course": "main",
    "contorno": "side",
    "contorni": "side",
    "side": "side",
    "side dish": "side",
    "piatto unico": "single",
    "piatti unici": "single",
    "one pot": "single",
    "zuppa": "soup",
    "zuppe": "soup",
    "minestra": "soup",
    "minestre": "soup",
    "vellutata": "soup",
    "soup": "soup",
    "insalata": "salad",
    "insalate": "salad",
    "salad": "salad",
    "colazione": "breakfast",
    "breakfast": "breakfast",
    "dolce": "dessert",
    "dolci": "dessert",
    "dessert": "dessert",
    "desserts": "dessert",
    "torta": "dessert",
    "torte": "dessert",
    "pane": "bread",
    "pizza": "bread",
    "lievitati": "bread",
    "bread": "bread",
    "snack": "snack",
    "spuntino": "snack",
    "merenda": "snack",
    "aperitivo": "snack",
    "salsa": "sauce",
    "salse": "sauce",
    "sugo": "sauce",
    "pesto": "sauce",
    "sauce": "sauce",
    "bevanda": "drink",
    "bevande": "drink",
    "drink": "drink",
    "smoothie": "drink",
    "frullato": "drink",
}


def forwards(apps, schema_editor):
    Recipe = apps.get_model("recipes", "Recipe")
    for recipe in Recipe.objects.filter(course="").prefetch_related("tags"):
        for tag in recipe.tags.all():
            course = TAG_COURSES.get(" ".join(tag.name.lower().split()))
            if course:
                Recipe.objects.filter(pk=recipe.pk).update(course=course)
                break


class Migration(migrations.Migration):
    dependencies = [("recipes", "0014_recipe_course_favorite_link")]

    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
