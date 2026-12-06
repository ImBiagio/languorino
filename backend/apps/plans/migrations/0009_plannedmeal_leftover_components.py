from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('plans', '0008_plannedmeal_free'),
    ]

    operations = [
        migrations.AddField(
            model_name='plannedmeal',
            name='leftover_components',
            field=models.JSONField(blank=True, null=True),
        ),
    ]
