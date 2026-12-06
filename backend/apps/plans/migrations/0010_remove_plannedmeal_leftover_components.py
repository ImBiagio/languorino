from django.db import migrations


class Migration(migrations.Migration):
    """Le grammature del pranzo-avanzo le calcola il codice dalla cena (ADR 0031):
    non serve piu' salvarle sulla cena."""

    dependencies = [
        ('plans', '0009_plannedmeal_leftover_components'),
    ]

    operations = [
        migrations.RemoveField(
            model_name='plannedmeal',
            name='leftover_components',
        ),
    ]
