"""Agrégats et rendu du rapport d'une passe d'enrichissement musical.

Séparé du reste parce qu'il ne décide de rien : il compte, il classe, il met en
forme. Les codes de raison qu'il agrège viennent de `music_links_matching` et
doivent rester STABLES — ce sont eux qui permettent de comparer deux passes.

Extrait de `enrich_music_links.py` (cf. `music_links_matching`).
"""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Any

from music_links_matching import (
    AMBIGUOUS_REASONS,
    PLATFORM_QOBUZ,
    PLATFORMS,
    REASON_QOBUZ_NON_LU,
    RecoOutcome,
    primary_type,
)
from qobuz_pages import PREFIXE_LOCALE


@dataclass(frozen=True)
class LinkedCase:
    reco_id: str
    title: str
    type_: str
    creator: str
    platform: str
    url: str
    source: str


@dataclass(frozen=True)
class RecoCase:
    """Le sort d'UNE reco examinée : ce qu'elle a reçu, ou pourquoi rien.

    `review` ne retient que les refus ambigus, et `reasons` ne compte que des
    totaux : ni l'un ni l'autre ne dit « cette reco-là est repartie sans rien,
    pour cette raison-là ». C'est pourtant ce qu'il faut pour dire à l'humain ce
    qui lui reste à faire, reco par reco (cf. l'étape `finaliser` de la chaîne).
    """

    reco_id: str
    title: str
    type_: str
    reason: str
    links: int


@dataclass(frozen=True)
class ReviewCase:
    reco_id: str
    title: str
    type_: str
    platform: str
    reason: str
    detail: str


@dataclass(frozen=True)
class QobuzNonLue:
    """Une carte dont Qobuz n'a pas pu être lu chez MusicBrainz (panne, arrêt, budget, coupure, erreur) : elle attend le passage suivant."""

    reco_id: str
    title: str
    cause: str


@dataclass(frozen=True)
class AdresseEtrangere:
    """Une adresse Qobuz étrangère de MusicBrainz posée faute de page française vérifiée (PR 6b, table L) ; `detail` en dit la raison."""

    reco_id: str
    title: str
    url: str
    detail: str


@dataclass
class Report:
    """Agrégats d'une passe (`run`)."""

    seen: int = 0
    written: int = 0
    #: Vrai quand `RECO_QOBUZ=0` a coupé la passe Qobuz. Porté par le rapport et
    #: non par les refus : une reco qui a trouvé Deezer et Spotify n'aurait
    #: gardé aucune trace du Qobuz absent, et on conclurait à tort que Qobuz ne
    #: connaît pas ces œuvres.
    qobuz_disabled: bool = False
    #: Les cartes `qobuz-non-lu`, tirées des refus et non de `reason` : une carte qui a trouvé Deezer est « liée » et
    #: n'aurait gardé aucune trace de Qobuz non lu (T3, plan v4, R-4). Un morceau n'y figure jamais (`qobuz-morceau`).
    qobuz_non_lues: list[QobuzNonLue] = field(default_factory=list)
    #: Les adresses étrangères posées, tirées de `MusicLink.source` (`qobuz-locale:<détail>`). `record` reçoit le sort
    #: APRÈS `_controler_qobuz` : une adresse que le contrôle a retirée n'est pas comptée (L6).
    qobuz_etrangeres: list[AdresseEtrangere] = field(default_factory=list)
    linked: list[LinkedCase] = field(default_factory=list)
    review: list[ReviewCase] = field(default_factory=list)
    outcomes: list[RecoCase] = field(default_factory=list)
    reasons: Counter = field(default_factory=Counter)
    by_platform: Counter = field(default_factory=Counter)
    by_type: dict[str, Counter] = field(
        default_factory=lambda: defaultdict(Counter))

    def record(self, reco: dict[str, Any], outcome: RecoOutcome) -> None:
        """Enregistre le sort d'une reco."""
        type_ = primary_type(reco)
        self.reasons[outcome.reason] += 1
        self.by_type[type_]["vues"] += 1
        reco_id = str(reco.get("id", ""))
        title = str(reco.get("title") or "")
        creator = str(reco.get("creator") or "")
        self.outcomes.append(RecoCase(reco_id, title, type_, outcome.reason,
                                      len(outcome.links)))

        for link in outcome.links:
            self.by_platform[link.platform] += 1
            self.by_type[type_]["liens"] += 1
            self.linked.append(LinkedCase(reco_id, title, type_, creator,
                                          link.platform, link.url, link.source))
            if link.source.startswith(PREFIXE_LOCALE):
                self.qobuz_etrangeres.append(AdresseEtrangere(reco_id, title, link.url, link.source[len(PREFIXE_LOCALE):]))
        for platform, reason, detail in outcome.refusals:
            if platform == PLATFORM_QOBUZ and reason == REASON_QOBUZ_NON_LU:
                self.qobuz_non_lues.append(QobuzNonLue(reco_id, title, detail))
            if reason in AMBIGUOUS_REASONS:
                self.review.append(ReviewCase(reco_id, title, type_, platform,
                                              reason, detail))


def format_report(report: Report) -> str:
    """Rapport lisible : par type, puis par plateforme, puis les refus."""
    lines = [
        "",
        f"{'type':10} {'vues':>6} {'liens posés':>12}",
        "-" * 72,
    ]
    for type_ in sorted(report.by_type):
        counts = report.by_type[type_]
        lines.append(f"{type_:10} {counts['vues']:6} {counts['liens']:12}")
    lines += ["-" * 72, "Liens par plateforme :"]
    for platform, n in sorted(report.by_platform.items()):
        lines.append(f"  {PLATFORMS[platform]['label']:14} {n:5}")
    if report.qobuz_disabled:
        lines.append("  Qobuz          COUPÉ (RECO_QOBUZ=0) — non interrogé")
    if report.qobuz_non_lues:
        n = len(report.qobuz_non_lues)
        lines.append(f"  Qobuz non lu : {n} carte{'s' if n > 1 else ''} (relancer plus tard)")
    if report.qobuz_etrangeres:
        n = len(report.qobuz_etrangeres)
        lines.append(f"  Qobuz : {n} adresse{'s étrangères posées' if n > 1 else ' étrangère posée'} (page française non vérifiée)")
    lines += ["Refus / raisons :"]
    for reason, n in report.reasons.most_common():
        lines.append(f"  {reason:26} {n:5}")
    lines += [
        "-" * 72,
        (f"Recos vues : {report.seen} · liens trouvés : {len(report.linked)} "
         f"· recos écrites : {report.written}"),
        f"À arbitrer à la main : {len(report.review)}",
    ]
    return "\n".join(lines)


def report_payload(report: Report) -> dict[str, Any]:
    """Version JSON-sérialisable du rapport (pour relecture humaine)."""
    return {
        "seen": report.seen,
        "written": report.written,
        "qobuzDisabled": report.qobuz_disabled,
        "qobuzNonLues": [{"id": c.reco_id, "title": c.title, "cause": c.cause}
                         for c in report.qobuz_non_lues],
        "qobuzEtrangeres": [{"id": c.reco_id, "title": c.title, "url": c.url, "detail": c.detail}
                            for c in report.qobuz_etrangeres],
        "reasons": dict(report.reasons),
        "byPlatform": dict(report.by_platform),
        "byType": {t: dict(c) for t, c in sorted(report.by_type.items())},
        "linked": [
            {"id": c.reco_id, "title": c.title, "type": c.type_,
             "creator": c.creator, "platform": c.platform, "url": c.url,
             "source": c.source}
            for c in report.linked
        ],
        "review": [
            {"id": c.reco_id, "title": c.title, "type": c.type_,
             "platform": c.platform, "reason": c.reason, "detail": c.detail}
            for c in report.review
        ],
        "outcomes": [
            {"id": c.reco_id, "title": c.title, "type": c.type_,
             "reason": c.reason, "links": c.links}
            for c in report.outcomes
        ],
    }
