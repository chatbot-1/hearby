"""Taste overlap with plain set maths (Jaccard). No ML on music data (Spotify policy III.14)."""


def _norm(name: str) -> str:
    n = " ".join(name.lower().replace("&", "and").split())
    return n[4:] if n.startswith("the ") else n


def _jaccard(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def match(my_artists: list, my_genres: list, their_artists: list, their_genres: list) -> dict:
    mine = {_norm(a): a for a in my_artists}
    theirs = {_norm(a): a for a in their_artists}
    shared_keys = mine.keys() & theirs.keys()
    j_artists = _jaccard(set(mine), set(theirs))

    g_mine = {_norm(g) for g in my_genres}
    g_theirs = {_norm(g): g for g in their_genres}
    shared_genres = [g_theirs[k] for k in g_theirs if k in g_mine]
    j_genres = _jaccard(g_mine, set(g_theirs))

    score = 0.7 * j_artists + 0.3 * j_genres if (g_mine and g_theirs) else j_artists
    # Keep their order (their top artists first)
    shared_artists = [theirs[k] for k in theirs if k in shared_keys]
    return {"score": round(score, 3), "sharedArtists": shared_artists, "sharedGenres": shared_genres}
