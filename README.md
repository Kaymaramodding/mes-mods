# Suivi de mes mods

Relevé automatique toutes les 15 minutes de 8 h à 22 h, puis toutes les heures la nuit (heure de Paris). Les chiffres (branche `donnees`) sont chiffrés avec le secret `APP_CODE`. La branche `images` contient les captures publiques des mods.

Secrets à créer dans Settings > Secrets and variables > Actions :
`MODHUB_EMAIL`, `MODHUB_PASSWORD`, `APP_CODE` (12 caractères ou plus), `NTFY_TOPIC`, `DEPART`.

Ne mets jamais un mot de passe ni le fichier DEPART.txt parmi les fichiers de ce dépôt : il est public.
