# Meteo-Seysses

Site : https://31elnomad.github.io/Meteo-Seysses/

Relevés de ma station Netatmo à Seysses, ma prévision sur 24 h (V1.1), les modèles de Météo-France et les scores.

## Comment ça marche

1. Des **automatismes** GitHub (`.github/workflows/`) lancent les scripts Python à intervalles réguliers.
2. Les **scripts** (`main.py`, `scripts/`) téléchargent ou calculent, puis écrivent des fichiers dans `data/`.
3. Les **pages** (`index.html`, `pages/`) lisent ces fichiers dans le navigateur et dessinent les graphiques.

Les scripts et les pages ne se parlent que par les fichiers de `data/`.

| Automatisme | Lance | Écrit |
|---|---|---|
| `cron.yml` | `main.py`, `scripts/bilans.py` | `data/AAAA/MM/*.csv`, `data/journaliers.csv` |
| `prevision.yml` | `scripts/forecast.py`, `modeles.py`, `archive_modeles.py`, `controle.py` | `data/previsions/`, `data/modeles/`, `data/controle.json` |
| `ensembles.yml` | `scripts/ensembles.py` | `data/modeles/pe-arome/` |
| `arome-pi.yml` | `scripts/arome_pi.py` | `data/modeles/arome-pi/` |

| Page du site | Fichiers |
|---|---|
| Accueil | `index.html` |
| Résumé des prévisions | `pages/resume.html`, `resume.js` |
| Détail des prévisions | `pages/prevision.html`, `prevision-horaire.js`, `prevision.js` |
| Observations, relevés | `pages/graphiques.html`, `graphiques.js` |
| Observations, capteurs | `pages/capteurs.html`, `controle.js` |
| Scores | `pages/scores-v1-1.html`, `scores.js`, `matrices.js` |
| Méthode | `pages/methode.html` |
| Heure de Paris, commune à toutes les pages | `pages/heure.js` |
| Bandeaux « Données en retard » et « Capteur à vérifier » (toutes les pages de données) | `pages/alerte.js` |

Les tests (`tests/`) se lancent tout seuls à chaque pull request (`tests.yml`) : une croix rouge veut dire qu'il ne faut pas merger.

## Par où commencer

1. `scripts/forecast.py`, fonctions `load_hourly`, `base_features`, `ridge_fit` puis `forecast` : c'est toute la prévision V1.1.
2. `pages/resume.js` : une page assez courte. Commencer par la fin, avec `init`, qui appelle les autres fonctions.
3. `scripts/modeles.py`, fonction `convert` : comment AROME et ARPEGE sont ramenés aux mêmes grandeurs que la station.

Dans une page, l'ordre est toujours le même : charger les fichiers, préparer les valeurs, dessiner.
