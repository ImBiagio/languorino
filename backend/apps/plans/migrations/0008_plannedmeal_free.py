from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('plans', '0007_repeat'),
    ]

    operations = [
        migrations.AddField(
            model_name='plannedmeal',
            name='free',
            field=models.BooleanField(db_default=False, default=False),
        ),
    ]
