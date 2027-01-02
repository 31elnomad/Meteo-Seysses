# Météo Seysses

**Site : https://31elnomad.github.io/Meteo-Seysses/**

Les relevés de ma station Netatmo à Seysses (Haute-Garonne) depuis juin 2023, ma propre prévision sur 24 h, et sa comparaison avec les modèles de Météo-France.

Projet personnel, amélioré petit à petit. Pour un danger météo, seule la [vigilance Météo-France](https://vigilance.meteofrance.fr/) fait foi.

## Ce qu'on trouve sur le site

| Page | Contenu | Fichiers |
|---|---|---|
| Accueil | Derniers relevés | `index.html` |
| Observations, relevés | Graphiques par jour, mois, année ou dates libres | `pages/graphiques.html`, `graphiques.js` |
| Scores, Double | V1.1.1, V1.1.6 et V1.2.2 en parallèle, comparées sur janvier 2027 | `pages/comparaison.html`, `comparaison.js`, `risques.js`, `membres.js`, `scripts/forecast_v15.py`, `forecast_v121.py`, `forecast_v16.py`, `membres_v117.py`, `membres_v121.py` |
| Scores, Essais (V1.1.2 à V1.2.2) | V1.1.1 comparée à sept essais (soleil, saison, réseau, pluie en deux étapes, moyenne de trois méthodes, quantité de pluie à partir des risques), à AROME et à ARPEGE, sur 2026 rejouée : scores par mois et par saison, taux d'occurrence des températures et de la pluie | `pages/essai-v1-2.html`, `essai-v1-2.js`, `pluie24h.js`, `scripts/essai_v12.py`, `essai_v121.py`, `essai_v122.py` |
| Observations, records | Records de chaque paramètre, par mois et par année | `pages/records.html`, `records.js` |
| Observations, capteurs | État des capteurs, alertes, écart avec AROME | `pages/capteurs.html`, `controle.js` |
| Prévision, résumé | Prochaines 24 h, avec pictogrammes et risques | `pages/resume.html`, `resume.js` |
| Prévision, par version | Un onglet par version, AROME et ARPEGE : une seule prévision à la fois | `pages/version.html`, `version.js`, `onglets.js` |
| Prévision, détail | Tous les modèles, variable par variable | `pages/prevision.html`, `prevision-horaire.js`, `prevision.js` |
| Scores | Erreurs des prévisions passées | `pages/scores-v1-1.html`, `scores.js`, `matrices.js` |
| Méthode | Tout ce qui est calculé, expliqué | `pages/methode.html`, `methode.js` |
| Méthode, réglages | Tous les réglages des versions (réseaux, arbres, pénalités, dosages), comparés au code par `tests/test_reglages.py` | `pages/reglages.html` |
| Méthode, cours | Douze cours sur le code, les algorithmes, l'IA et la vérification, avec des essais à manipuler | `pages/cours.html`, `cours.js`, `scripts/cours.py` |

Communs aux pages : `pages/heure.js` (tout est à l'heure de Paris, quel que soit l'appareil) et `pages/alerte.js` (bandeaux « Données en retard », « Capteur à vérifier » et « Record battu »). `pages/agrandir.js` ajoute le bouton qui met un graphique en plein écran.

## Les prévisions

| Nom | Origine | Portée affichée | Mise à jour |
|---|---|---|---|
| **V1.1.1** | Mon modèle : régression ridge sur l'historique de la station, avec 25 scénarios | 24 h, heure par heure | 0, 6, 12 et 18 h |
| V1.1.6 | Nouvelle version à l'essai : soleil, saison, une régression par réseau, pluie en deux étapes, risque de dépasser 0,1, 1 et 5 mm sur 24 h et 25 scénarios | 24 h, heure par heure | avec chaque V1.1.1 |
| V1.3.1 | En double : la V1.1.1, avec les METAR d'une trentaine d'aérodromes, les nuages, le risque de pluie, le temps de chaque heure et 25 scénarios ([page](https://31elnomad.github.io/Meteo-Seysses/pages/essai-v1-3.html)) | 24 h, heure par heure | avec chaque V1.1.1 |
| V1.3.2 | À l'essai : la V1.2.2, corrigée par ce que les METAR apportent, avec 25 scénarios ([page](https://31elnomad.github.io/Meteo-Seysses/pages/essai-v1-3.html?version=v132)) | 24 h, heure par heure | avec chaque V1.1.1 |
| V1.3.3 | En double : les trois méthodes de la V1.2.2, réapprises avec les METAR et 17 stations Météo-France proches, avec 25 scénarios ([page](https://31elnomad.github.io/Meteo-Seysses/pages/essai-v1-3.html?version=v133)) | 24 h, heure par heure | avec chaque V1.1.1, vers H+15 |
| AROME, ARPEGE | Météo-France, via Open-Meteo | 24 h, heure par heure | avec chaque V1.1.1 |
| PE-AROME | Météo-France (API) : 25 scénarios | toutes les 3 h | 4 réseaux par jour |
| PI V1.1.1 | Ma prévision immédiate : même méthode que la V1.1.1, sur des relevés groupés par 15 min | 6 h, tous les quarts d'heure | toutes les heures |
| PI V1.1.6, PI V1.2.2 | Les deux chaînes en double, en prévision immédiate | 6 h, tous les quarts d'heure | toutes les heures |
| PI V1.3.1 | En double : la PI V1.1.1, avec les METAR de l'heure, les nuages et le temps | 6 h, tous les quarts d'heure | toutes les heures, vers H+10 |
| PI V1.3.2 | À l'essai : la PI V1.2.2, corrigée par les METAR | 6 h, tous les quarts d'heure | toutes les heures, après les autres PI |
| PI V1.3.3 | En double : même méthode que la V1.3.3, avec les relevés de l'heure | 6 h, tous les quarts d'heure | toutes les heures, après les autres PI |
| AROME-PI | Météo-France, via Open-Meteo | 6 h, tous les quarts d'heure | toutes les heures |

La V1.1.1 n'utilise que les relevés de la station : elle ne voit pas arriver les perturbations.

## Comment ça marche

1. Des **automatismes** GitHub (`.github/workflows/`) lancent les scripts Python à intervalles réguliers.
2. Les **scripts** (`main.py`, `scripts/`) téléchargent ou calculent, puis écrivent des fichiers dans `data/`.
3. Les **pages** lisent ces fichiers dans le navigateur et dessinent les graphiques.

Les scripts et les pages ne se parlent que par les fichiers de `data/`. Il n'y a ni serveur ni base de données.

| Automatisme | Quand | Lance | Écrit |
|---|---|---|---|
| `cron.yml` | toutes les 5 à 10 min | `main.py`, `scripts/bilans.py`, `scripts/vigilance.py` | relevés, piles, bilans journaliers, vigilance |
| `prevision.yml` | 0, 6, 12 et 18 h (Paris) | `scripts/forecast.py`, `modeles.py`, `forecast_v15.py`, `forecast_v16.py`, `archive_modeles.py`, `controle.py` | V1.1.1, scores, AROME, ARPEGE, contrôle des capteurs |
| `ensembles.yml` | à chaque réseau PE-AROME | `scripts/ensembles.py` | PE-AROME |
| `arome-pi.yml` | toutes les heures | `scripts/arome_pi.py` | AROME-PI |
| `pi-station.yml` | toutes les heures | `scripts/pi_station.py`, `pi_doubles.py` | PI V1.1.1, V1.1.6 et V1.2.2 |
| `metar.yml` | toutes les heures, à partir de H+8 | `scripts/metar.py` | METAR |
| `pi-v131.yml` | toutes les heures, après `metar.yml` | `scripts/pi_v131.py` | PI V1.3.1 |
| `pi-v132.yml` | toutes les heures, après les autres PI | `scripts/pi_v132.py` | PI V1.3.2 |
| `v133.yml` | toutes les heures, après les stations et les autres PI | `scripts/forecast_v133.py`, `membres_v133.py` (largeur : `dispersion.py`), `pi_v133.py` | V1.3.3, ses scénarios et sa PI |
| `apprendre-v133.yml` | le 2 janvier, avril, juillet et octobre | les mêmes, avec `--apprendre` | modèles de la V1.3.3 |
| `apprendre-v131.yml` | le 1er du mois | `scripts/forecast_v131.py --apprendre` | poids de la V1.3.1 |
| `stations.yml` | toutes les heures, à partir de H+6 | `scripts/stations.py` | stations Météo-France, toutes les 6 min |
| `archive-stations.yml` | le 3 du mois | `scripts/archive_stations.py` | range les mois terminés depuis plus de 30 jours dans la release `archive-stations`, après avoir relu la copie |
| `archive-metar.yml` | à la main | `scripts/archive_metar.py` | rien dans le dépôt : archive jointe à la release `archive-metar` |
| `tests.yml` | à chaque pull request | les tests | rien |

L'horloge de GitHub saute des lancements. Un service extérieur déclenche donc `cron.yml` et `prevision.yml` toutes les 5 min, et PE-AROME, AROME-PI, la PI V1.1.1 et les METAR suivent `cron.yml`. Une étape déjà faite n'est pas refaite.

## Les données

| Dossier ou fichier (dans `data/`) | Contenu |
|---|---|
| `AAAA/MM/AAAA-MM-JJ.csv` | Relevés de la station, un toutes les 5 min |
| `journaliers.csv` | Un bilan par jour : extrêmes de chaque paramètre, température moyenne, pluie |
| `resumes.csv` | Moyennes de chaque journée, pour l'ancienne prévision du lendemain |
| `jour.csv` | Bilan provisoire de la journée en cours, mêmes colonnes |
| `previsions/AAAA/MM/AAAA-MM-JJ_HH.csv` | Une prévision V1.1.1, nommée par son heure de départ (Paris) |
| `previsions/pi/AAAA/MM/AAAA-MM-JJ.csv` | PI V1.1.1 : tous les départs d'une journée UTC (`depart`, « Z »), 25 quarts d'heure par départ |
| `previsions/pi/v1-1-6/`, `previsions/pi/v1-2-2/` | PI V1.1.6 et V1.2.2, même format, avec le risque de pluie ; `v1-2-2/modeles/` : arbre et réseaux, appris sur les relevés d'avant 2027 (`scripts/pi_doubles.py --apprendre`) |
| `previsions/pi/comparaison.json` | Erreurs des trois PI, sur 2026 rejoué et en direct (`pages/pi-double.js`) |
| `previsions/pi/v1-3-1/` | PI V1.3.1 (`scripts/pi_v131.py`) : même format que les autres PI, avec les nuages et le temps ; `comparaison.json` : erreurs des quatre PI |
| `previsions/v1-5/AAAA/MM/` | Prévisions V1.1.6 (ancien nom : V1.5), avec la probabilité de pluie (`RainChance`) ; comparaison dans `previsions/comparaison-2027-01.json` |
| `previsions/v1-6/AAAA/MM/` | Suite de la V1.1.6 (ancien nom : V1.6, puis V1.1.7) : risque de dépasser 0,1, 1 et 5 mm sur 24 h ; vérification dans `previsions/risques-24h.json` (`pages/risques.js`) |
| `oper.json` | Version en oper, date de sa mise en service et versions en double ; affichées par `pages/oper.js`. À changer le jour d'une bascule |
| `previsions/essai-v1-2-2.json` | V1.2.2 (pluie sur 24 h) rejouée sur 2026 : scores (`scripts/essai_v122.py`) |
| `previsions/v1-2-1/rejeu-2026.csv.gz` | V1.2.2 (ancien nom : V1.2.1) rejouée sur 2026 (`scripts/essai_v121.py`, qui demande `lightgbm` et `torch`, puis `essai_v122.py` pour la pluie) ; `risque` : risque de pluie des deux premières heures. Lue par `scripts/essai_v12.py` |
| `previsions/v1-2-1/AAAA/MM/` | V1.2.2 en direct, 2e chaîne en double jusqu'au 31/01/2027 à 18 h (`scripts/forecast_v121.py`). `modeles/` : modèles appris sur les relevés d'avant 2027 ; `moyennes-fin-2026.csv.gz` : prévisions passées, pour corriger les erreurs récentes |
| `previsions/v1-6/membres/AAAA/MM/` | Les 25 scénarios de la V1.1.6, même format que `previsions/marges/`, gardés 30 jours ; scores par émission dans `previsions/v1-6/scores-membres.csv`, comparaison avec la V1.1.1 dans `previsions/membres-v117.json` (`pages/membres.js`). `previsions/v1-5/rejeu-2026.csv.gz` : V1.1.6 rejouée sur 2026, pour ses erreurs passées |
| `previsions/v1-2-1/membres/AAAA/MM/` | Les 25 scénarios de la V1.2.2 (`scripts/membres_v121.py`), gardés 30 jours : ses propres erreurs passées, et les pluies de la V1.1.6. Scores par émission dans `previsions/v1-2-1/scores-membres.csv`, comparaison avec la V1.1.1 et la V1.1.6 dans `previsions/membres-v121.json` |
| `previsions/v1-3-1/` | V1.3.1 (`scripts/forecast_v131.py`) : `AAAA/MM/` une prévision par départ, avec `RainChance` (%), `CloudOctas` (octas, à Blagnac), `ConvectionChance` (%, CB ou TCU à Blagnac) et `temps` ; `derniere.json` est la dernière, lue par `pages/essai-v1-3.js` ; `modele.npz` contient les poids. `membres/` : 25 scénarios (`scripts/membres_v131.py`), gardés 30 jours, nuages compris ; duels dans `previsions/membres-v131.json` ; `derniers-membres.json` est le dernier, `scores-membres.json` les compare aux autres versions, et `rejeu-2026.csv.gz` donne leurs erreurs passées. Rejeu de 2026 : `previsions/essai-v1-3-1.json` |
| `previsions/v1-3-2/`, `previsions/pi/v1-3-2/` | V1.3.2 (`scripts/forecast_v132.py`, `membres_v132.py`, `pi_v132.py`) : mêmes fichiers que la V1.3.1. `dosages.json` : part de l'apport des METAR ajoutée à la V1.2.2, réglée sur 2026. Scores de juillet à décembre 2026 : `previsions/essai-v1-3-2.json` |
| `previsions/v1-3-3/`, `previsions/pi/v1-3-3/` | V1.3.3 (`scripts/forecast_v133.py`, `membres_v133.py`, `pi_v133.py`, et `voisins.py` pour les stations et les METAR) : mêmes fichiers que la V1.3.2, avec `HumidityBrut` et `GustStrengthBrut`, les prévisions avant correction des erreurs récentes. `modeles/` : régression, arbres et réseaux. `rejeu-2026.csv.gz` : 2026 rejouée (`forecast_v133.py --rejeu`, puis `--reunir`). Scores : `previsions/essai-v1-3-3.json` ; scénarios de janvier : `previsions/v1-3-3/scores-membres.csv` et `previsions/membres-v133.json` |
| `cours.json` | Chiffres et courbes de la page Cours, calculés à la demande par `scripts/cours.py` (demande `lightgbm`) |
| `previsions/poids.json` | Poids des régressions (V1.1.1 et V1.1.6), refaits une fois par jour, et influence des relevés sur l'arbre et les réseaux de la V1.2.2 (`scripts/poids.py`, avec `--methodes` quand ils sont réappris). Affichés par `pages/poids.js` |
| `previsions/marges/` | Marges d'erreur et 25 scénarios de la V1.1.1 (scénarios gardés 30 jours) |
| `previsions/scores.json`, `stats.json`, `periodes/`, `matrices/` | Scores, au total et par période ; `matrices/` : prévu et observé de chaque départ, par mois et par source (`v116`, `v122`, `v131`, `v133`, `arome`, `arpege`), lus par `pages/matrices.js` et `pages/jours.js` |
| `modeles/arome/`, `modeles/arpege/` | AROME et ARPEGE, aux mêmes heures et avec les mêmes colonnes que la V1.1.1 |
| `modeles/passages/` | Réseaux complets d'AROME et d'ARPEGE, avec les niveaux d'altitude |
| `modeles/pe-arome/`, `modeles/arome-pi/` | Un fichier par réseau, nommé par son heure de départ (UTC, « Z ») |
| `modeles/historique/` | AROME et ARPEGE heure par heure, de fin 2023 à novembre 2026, pour le contrôle des capteurs |
| `metar/AAAA/MM/AAAA-MM-JJ.csv` | METAR des aérodromes à moins de 300 km, par journée UTC (`time`, « Z ») : `Pressure` est le QNH, `Visibility` est en mètres (10000 = 10 km ou plus), `raw` est le message d'origine. Utilisés par la V1.3.1 |
| release [`archive-metar`](https://github.com/31elnomad/Meteo-Seysses/releases/tag/archive-metar) | Hors du dépôt : METAR depuis juin 2023, un fichier compressé par an, mêmes colonnes ; `bilan.csv` donne la part des messages présents par terrain. Se refait avec `archive-metar.yml` |
| `stations/AAAA/MM/AAAA-MM-JJ.csv` | Stations Météo-France à moins de 50 km, toutes les 6 min, par journée UTC (`time`, « Z »). `Rain` : mm en 6 min ; `GustStrength` : rafale sur 10 min ; `Sunshine` : minutes ; `Radiation` : kJ/m² en 6 min ; `Soil10` à `Soil100` : température du sol (cm) ; `Cloud` : octas, aux heures rondes seulement. Une case vide : non mesuré. Pas encore utilisés par les prévisions |
| `stations/stations.csv` | Ces stations, avec distance (km), direction (degrés) et dernier relevé |
| release `archive-stations` | Hors du dépôt : les mêmes relevés après 30 jours, un fichier compressé par mois |
| `metar/stations.csv` | Aérodromes rencontrés, avec leur distance (km) et leur direction (degrés) depuis Seysses |
| `controle.json` | État des capteurs, alertes, suivi mensuel et vent par direction |
| `vigilance/` | Vigilance de la Haute-Garonne : `actuelle.json` (dernière carte), `historique.csv` (jaune ou plus depuis juin 2023) |
| `records.json` | Records battus depuis deux mois, journée en cours comprise |
| `modules.csv` | Pile et signal de chaque module, une fois par jour |
| `calme.csv` | Part des heures calmes de chaque jour selon AROME, pour le graphique « Vent faible » |
| `journal.json` | Interventions sur la station (abri, nettoyage…), écrites à la main ; les changements de pile s'ajoutent tout seuls à la frise |

Unités : °C, %, hPa, km/h et mm. Les directions sont en lettres dans les relevés (N, NNE…) et en degrés dans les prévisions. Certains anciens fichiers de relevés ont des noms de colonnes en français : les scripts et les pages lisent les deux.

## Fiabilité des mesures

- **Vent** : l'anémomètre est bas et abrité, il mesure donc moins qu'AROME. Depuis l'été 2025, il mesure aussi trop de vent par temps calme, et depuis fin octobre 2026 le vent moyen ne suit plus AROME. Les scores de vent sont à lire avec prudence. L'état du jour est sur la page [Capteurs](https://31elnomad.github.io/Meteo-Seysses/pages/capteurs.html).
- **Température** : l'abri a été changé en 2026. Les après-midi ensoleillés de mars à début juin 2026 sont environ 0,5 à 1 °C trop chauds par rapport aux autres années.
- **Humidité, pression** : aucune rupture détectée depuis avril 2024.

## Lire le code

Chaque fonction a un commentaire qui dit ce qu'elle fait. Pour commencer :

1. `scripts/forecast.py`, fonctions `load_hourly`, `base_features`, `ridge_fit` puis `forecast` : c'est toute la prévision V1.1.1.
2. `pages/resume.js` : une page assez courte. Commencer par la fin, avec `init`, qui appelle les autres fonctions.
3. `scripts/modeles.py`, fonction `convert` : comment AROME et ARPEGE sont ramenés aux mêmes grandeurs que la station.
4. `scripts/controle.py`, fonctions `measure` puis `judge` : comment une panne de capteur est repérée.

Dans une page, l'ordre est toujours le même : charger les fichiers, préparer les valeurs, dessiner.

## Essayer chez soi

Il faut Python 3.12, et Node 22 pour tester les pages.

```bash
pip install -r requirements.txt

# voir le site sur http://localhost:8000
python -m http.server

# lancer les tests
python -m unittest tests.test_netatmo tests.test_controle tests.test_bilans tests.test_scores tests.test_vigilance tests.test_essai tests.test_v15 tests.test_v16 tests.test_v122 tests.test_poids tests.test_membres tests.test_v121 tests.test_pi tests.test_pi_doubles tests.test_stations tests.test_metar tests.test_v131 tests.test_pi_v131 tests.test_membres_v131 tests.test_v132 tests.test_reglages tests.test_v133
node --test tests/graphiques.test.js tests/essai-v1-3.test.js tests/cours.test.js
```

Le site, `scripts/forecast.py` et `scripts/controle.py` marchent sans compte ni clé. `scripts/ensembles.py` demande en plus le paquet `eccodes`.

## Modifier le projet

Chaque changement passe par une pull request. Les tests se lancent tout seuls : avec une croix rouge, ne pas merger. Quand un fichier `.js` change, augmenter son numéro `?v=` dans la page HTML, sinon les navigateurs peuvent garder l'ancien.

Les clés sont dans les secrets du dépôt (Settings → Secrets and variables → Actions), jamais dans le code :

| Secret | Sert à |
|---|---|
| `CLIENT_ID`, `CLIENT_SECRET`, `REFRESH_TOKEN` | Lire la station Netatmo |
| `GH_PAT` | Enregistrer le nouveau jeton Netatmo à chaque lancement |
| `METEOFRANCE_API_KEY` | Télécharger PE-AROME |

## Sources et licence

Relevés : station Netatmo personnelle. AROME, ARPEGE, PE-AROME et AROME-PI : Météo-France, en direct ou par [Open-Meteo](https://open-meteo.com/). METAR : [aviationweather.gov](https://aviationweather.gov/) (NOAA), archive : [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/).

Code sous licence [GNU GPL v3](LICENSE).
