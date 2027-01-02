"""PI V1.3.1, à l'essai : prévision immédiate avec les METAR, les nuages et le temps. Un départ par heure, 6 h, un pas de 15 min.

Mêmes relevés et mêmes variables que la PI V1.1.1 (scripts/pi_station.py), plus les METAR, lus comme dans la V1.3.1
(scripts/forecast_v131.py). Différence importante : ici, le METAR de l'heure du départ sert. Un message vieux de 30 min ferait perdre
près de la moitié du gain sur la première heure. La PI part donc après la collecte des METAR, vers H+10 (pi-v131.yml).
Les poids sont réappris une fois par mois, sur des départs toutes les 30 min, comme les METAR.

data/previsions/pi/v1-3-1/AAAA/MM/AAAA-MM-JJ.csv : même format que les autres PI, avec RainChance (%), CloudOctas (octas, à
Blagnac), ConvectionChance (%) et temps ; derniere.json : le dernier départ, lu par pages/essai-v1-3.js.
comparaison.json : erreurs des quatre PI, sur 2026 rejoué et en direct.
Usage : python scripts/pi_v131.py                       (départs des dernières 24 h qui manquent)
        python scripts/pi_v131.py --apprendre ARCHIVE   (ARCHIVE : dossier des metar-AAAA.csv.gz)
        python scripts/pi_v131.py --rejeu ARCHIVE       (rejoue 2026)
"""
import json
import sys

import numpy as np
import pandas as pd

import forecast as fc
import forecast_v131 as v131
import pi_doubles as doubles
import pi_station as pi

NAME = "v1-3-1"
FOLDER = pi.OUT / NAME
MODEL, LATEST, RESULT = FOLDER / "modele.npz", FOLDER / "derniere.json", FOLDER / "comparaison.json"
PENALTY = 3000.0  # pénalité des METAR
EVERY = pd.Timedelta(minutes=30)  # pas des départs d'apprentissage
STEPS, STEP = pi.STEPS, pi.STEP
LATE = pd.Timedelta(hours=1)  # âge maximal du METAR de Blagnac pris comme observation des nuages


def truth_of(table, messages):
    """Grandeurs à prévoir, une ligne par quart d'heure : la station, la pluie (oui ou non) et les nuages de Blagnac."""
    out = table[pi.TARGETS].copy()
    out["wet"] = (np.round(table["R"], 2) >= v131.WET - 1e-6).astype(float).where(table["R"].notna())
    out["R"] = np.log1p(table["R"])
    one = messages.loc[messages["station"] == v131.AIRPORT, ["all", "CB"]]
    seen = one[~one.index.duplicated(keep="last")].reindex(table.index, method="ffill", tolerance=LATE)
    out["cover"], out["storm"] = seen["all"].to_numpy(), seen["CB"].where(seen["all"].notna()).to_numpy()
    return out[v131.TARGETS].to_numpy()


def prepare(table, messages):
    """Départs d'apprentissage : heures, aérodromes, variables (station, METAR) et {échéance : grandeurs à prévoir}."""
    index = table.index[table.index == table.index.floor(EVERY)]
    stations = []
    for station, one in messages.groupby("station"):
        if (v131.latest(one[~one.index.duplicated(keep="last")][v131.LEVELS], index).notna().mean() >= v131.COMPLETE).all():
            stations.append(station)
    truth, place = truth_of(table, messages), table.index.get_indexer(index)
    padded = np.concatenate([truth, np.full((STEPS, truth.shape[1]), np.nan)])
    return index, stations, pi.inputs(table).reindex(index).to_numpy(), v131.airports(messages, index, stations), lambda step: padded[place + step]


def design(base, other, index, step):
    """Variables d'une échéance : constante, heure et saison de l'heure prévue, station, METAR."""
    return np.column_stack([np.ones(len(base)), pi.calendar(index + step * STEP), base, other])


def solve(products, size, own):
    """Poids, avec une pénalité par famille de variables."""
    penalty = np.full(size, PENALTY)
    penalty[:own] = fc.RIDGE
    penalty[0] = 0
    return np.linalg.solve(products[0] + np.diag(penalty), products[1])


def learn(table, messages):
    """Apprend les 24 échéances sur tous les relevés donnés."""
    index, stations, base, other, truth = prepare(table, messages)
    size, known = base.shape[1], ~np.isnan(base).any(axis=1)
    mean, scale = v131.scaling(np.column_stack([base, other])[known])
    base, other = v131.scaled(base, mean[:size], scale[:size]), v131.scaled(other, mean[size:], scale[size:])
    weights, borders = [], []
    for step in range(1, STEPS + 1):
        x, y = design(base, other, index, step), truth(step)
        good = known & ~np.isnan(y).any(axis=1)
        found = solve(v131.gram(x[good], y[good]), x.shape[1], 1 + v131.CALENDAR + size)
        weights.append(found)
        borders.append(v131.limits(x[good] @ found, y[good]))
    return {"stations": np.array(stations), "mean": mean, "scale": scale, "weights": np.array(weights, dtype="float32"), "limits": np.array(borders), "until": np.array(str(index[-1]))}


def forecast(model, table, features, messages, issue, now):
    """Les 25 lignes d'un départ, ou None si des relevés ou des METAR manquent. Rien après le départ n'est lu."""
    if not pi.ready(table, features, issue):
        return None
    messages = messages[messages.index <= issue]
    other = v131.airports(messages, pd.DatetimeIndex([issue]), model["stations"])
    fresh = messages.loc[messages.index == issue, "station"].nunique()
    if np.isnan(other).mean() > 0.5 or (fresh < len(model["stations"]) / 2 and now - issue < pd.Timedelta(minutes=50)):
        return None  # les METAR de l'heure ne sont pas encore tous là : on attend, jusqu'à H+50
    size = features.shape[1]
    base = v131.scaled(features.loc[[issue]].to_numpy(), model["mean"][:size], model["scale"][:size])
    other = v131.scaled(other, model["mean"][size:], model["scale"][size:])
    raw = np.stack([(design(base, other, pd.DatetimeIndex([issue]), step) @ model["weights"][step - 1])[0] for step in range(1, STEPS + 1)])
    value = v131.convert(raw)
    out = pi.lines_of(table, features, issue, {key: value[key][None, :] for key in pi.TARGETS}, now)
    first = truth_of(table.loc[[issue]], messages)[0]  # 1re ligne : observée
    first = np.where(np.isnan(first), raw[0], first)
    seen, kinds = v131.convert(first), v131.weather(np.vstack([first, raw]), np.vstack([[*v131.SKY["cover"], 0.5, 0.5], model["limits"]]))
    place = len(out.columns) - 1  # avant « calcul »
    for name, key, factor, digits in (("RainChance", "wet", 100, 0), ("CloudOctas", "cover", 1, 1), ("ConvectionChance", "storm", 100, 0)):
        column = np.round(factor * np.concatenate([[seen[key]], value[key]]), digits)
        out.insert(place, name, column.astype(int) if digits == 0 else column)
        place += 1
    out.insert(place, "temps", kinds)
    return out


def live(table, features, more=None):
    """Erreurs en direct des PI, sur leurs départs communs. `more` : dossiers d'autres PI, {nom : dossier}."""
    chains = {name: doubles.read_all(folder) for name, folder in (("v111", ""), *doubles.FOLDERS.items(), ("v131", NAME), *(more or {}).items())}
    names = sorted(set.intersection(*(set(chain) for chain in chains.values())))
    if not names:
        return None
    issues = pd.DatetimeIndex([pd.Timestamp(f"{name[:10]} {name[11:13]}:00", tz="UTC") for name in names])
    found = {name: {key: np.stack([chain[issue][column].to_numpy(dtype=float)[1:] for issue in names]) for key, column in pi.COLUMNS.items()} for name, chain in chains.items()}
    found["persistance"] = doubles.persistence(features, issues)
    return {"departs": len(names), "debut": names[0], "fin": names[-1], "scores": doubles.scores(found, doubles.truth_of(table, issues))}


def update(part, value):
    """Remplace une partie de la comparaison (« rejeu » ou « direct »)."""
    content = json.loads(RESULT.read_text()) if RESULT.exists() else {}
    RESULT.write_text(json.dumps({**content, part: value}, separators=(",", ":"), allow_nan=False))


def run(now):
    """Calcule les départs des dernières 24 h qui manquent."""
    wanted = pi.missing(now, folder=NAME)
    if not wanted:
        return
    model, table, messages, done = v131.load(MODEL), pi.load(), v131.messages(v131.read_files(days=5)), False
    features = pi.inputs(table)
    for issue in wanted:
        out = forecast(model, table, features, messages, issue, now)
        print(f"{issue:%d/%m %H} UTC : {'relevés ou METAR absents' if out is None else 'calculé'}", flush=True)
        if out is None:
            continue
        pi.save(out, issue, NAME)
        LATEST.write_text(json.dumps({"depart": pi.name_of(issue), "lignes": json.loads(out.drop(columns=["depart", "calcul"]).to_json(orient="records"))}, separators=(",", ":")))
        done = True
    if done:
        update("direct", live(table, features))


def replay(table, messages, year=2026):
    """Rejoue une année, un départ par heure : tout est réappris au début de chaque mois, sur le passé seulement."""
    index, _, base, other, truth = prepare(table, messages)
    size, known, own = base.shape[1], ~np.isnan(base).any(axis=1), 1 + v131.CALENDAR + base.shape[1]
    values = np.column_stack([base, other])
    values = v131.scaled(values, *v131.scaling(values[known & (index.year < year)]))
    months, hours = pd.date_range(f"{year}-01-01", periods=13, freq="MS", tz="UTC"), np.flatnonzero((index.year == year) & (index.minute == 0))
    found, facts = {"v111": [], "v131": []}, {"couvert": [], "pluie": []}
    for step in range(1, STEPS + 1):
        x, y = design(values[:, :size], values[:, size:], index, step), truth(step)
        good, target, learned, total = known & ~np.isnan(y).any(axis=1), index + step * STEP, np.zeros(len(x), dtype=bool), None
        alone, full, said = np.full((len(x), y.shape[1]), np.nan), np.full((len(x), y.shape[1]), np.nan), np.zeros((len(x), 2), dtype=bool)
        for start, end in zip(months[:-1], months[1:]):
            new = good & (target < start) & ~learned
            learned |= new
            part = v131.gram(x[new], y[new])
            total = part if total is None else (total[0] + part[0], total[1] + part[1])
            weights = solve(total, x.shape[1], own)
            now = known & (index >= start) & (index < end)
            alone[now], full[now] = x[now][:, :own] @ solve((total[0][:own, :own], total[1][:own]), own, own), x[now] @ weights
            border = v131.limits(x[learned] @ weights, y[learned])
            said[now] = np.column_stack([full[now][:, v131.TARGETS.index("cover")] >= border[1], full[now][:, v131.TARGETS.index("wet")] >= border[2]])
        for name, raw in (("v111", alone), ("v131", full)):
            found[name].append(v131.convert(raw[hours]))
        now_, then = truth(0)[hours], y[hours]
        kept = ~np.isnan(then).any(axis=1) & ~np.isnan(now_).any(axis=1) & known[hours]
        for k, (name, key, least) in enumerate((("couvert", "cover", v131.SKY["cover"][1]), ("pluie", "wet", 0.5))):
            column = v131.TARGETS.index(key)
            facts[name].append((then[kept, column] >= least, said[hours][kept, k], now_[kept, column] >= least))
        print(f"échéance {step}", flush=True)
    chains = {name: {key: np.column_stack([part[key] for part in parts]) for key in pi.COLUMNS} for name, parts in found.items()}
    content = {"annee": year, "departs": len(hours), "scores": doubles.scores(chains, doubles.truth_of(table, index[hours])), "temps": {}}
    others = json.loads(doubles.RESULT.read_text())["rejeu"]["scores"] if doubles.RESULT.exists() else {}
    for column, versions in content["scores"].items():
        versions.update({name: others[column][name] for name in ("v111", "v116", "v122", "persistance") if column in others})
    for name, parts in facts.items():
        content["temps"][name] = []
        for band in doubles.BANDS:
            fact, call, same = (np.concatenate([part[k] for part in parts[band]]) for k in range(3))
            content["temps"][name].append({"cas": round(100 * float(fact.mean()), 1), "v131": round(100 * float(fact[call].mean())), "persistance": round(100 * float(fact[same].mean()))})
    update("rejeu", content)


def main():
    """Prévision, apprentissage ou rejeu, selon l'option."""
    if len(sys.argv) < 3:
        run(pd.Timestamp.now("UTC"))
        return
    FOLDER.mkdir(parents=True, exist_ok=True)
    table, messages = pi.load(), v131.messages(v131.read_files(archive=sys.argv[2]))
    if sys.argv[1] == "--apprendre":
        month = pd.Timestamp.now(pi.PARIS).normalize().replace(day=1).tz_convert("UTC")
        model = learn(table[table.index <= month], messages)
        np.savez_compressed(MODEL, **model)
        print(f"{len(model['stations'])} aérodromes, relevés jusqu'au {model['until']}")
    elif sys.argv[1] == "--rejeu":
        replay(table[table.index <= "2027-01-01 06:00+00:00"], messages)
        print(RESULT.read_text())
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
