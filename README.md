# Suivi de mes mods

Relevé automatique toutes les 15 minutes de 8 h à 22 h, puis toutes les heures la nuit (heure de Paris). Les chiffres (branche `donnees`) sont chiffrés avec le secret `APP_CODE`. La branche `images` contient les captures publiques des mods.

Secrets, dans Settings > Secrets and variables > Actions :
`MODHUB_EMAIL`, `MODHUB_PASSWORD`, `APP_CODE` (12 caractères ou plus), `NTFY_TOPIC`, `DEPART`, `SYNC_TOKEN`.

Sauvegarde : une copie chiffrée part chaque jour dans le dépôt privé `mes-mods-notes`, dossier `sauvegardes` (30 derniers jours, puis une par mois).
Pour revenir en arrière : Actions > Relevé ModHub > Run workflow, et écrire `restaurer 2027-01-15` dans la case. Pour annuler : `restaurer annuler`.

Ne mets jamais un mot de passe, une clé ni le fichier DEPART.txt parmi les fichiers de ce dépôt : il est public.
