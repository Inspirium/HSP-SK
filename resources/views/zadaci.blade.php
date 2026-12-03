<!DOCTYPE html>
<html lang="hr">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="csrf-token" content="{{ csrf_token() }}">
    <title>Zadaci · CUP</title>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="stylesheet" href="https://fonts.googleapis.com/css?family=Open+Sans:300,400,600,700&amp;subset=latin-ext&amp;display=swap">
    <link rel="stylesheet" href="{{ asset('css/zadaci.css') }}?v={{ @filemtime(public_path('css/zadaci.css')) }}">
</head>
<body>
<header class="top"><div class="wrap">
    <a class="brand" href="{{ url('zadaci') }}"><b>CUP</b> Zadaci</a>
    <input class="search" id="search" type="search" placeholder="Traži zadatak ili osobu…" aria-label="Traži">
    <div class="me">
        <a class="back" href="{{ url('tasks') }}" title="Otvori zadatke u punom CUP sučelju">Puni CUP</a>
        <span class="me-name" id="me-name"></span>
        <span id="me-av"></span>
    </div>
</div></header>

<main class="wrap">
    <form class="quick" id="quick" autocomplete="off">
        <div class="q-title">Novi zadatak</div>
        <input id="q-name" placeholder="Što treba napraviti?" aria-label="Naziv zadatka" maxlength="190">
        <div class="picker" id="q-who-wrap">
            <input id="q-who" placeholder="Komu?" aria-label="Komu" autocomplete="off">
            <div class="pick-list" id="q-who-list" hidden></div>
        </div>
        <input id="q-date" type="date" aria-label="Rok">
        <div class="prio" role="group" aria-label="Prioritet">
            <button type="button" class="h" data-p="high" aria-pressed="false">Hitno</button>
            <button type="button" class="m" data-p="medium" aria-pressed="true">Normalno</button>
            <button type="button" class="l" data-p="low" aria-pressed="false">Nisko</button>
        </div>
        <button class="btn" type="submit" id="q-send">Pošalji zadatak</button>
        <textarea id="q-desc" placeholder="Opis (nije obavezno)" aria-label="Opis" rows="2" hidden></textarea>
        <div class="chips" id="q-files" hidden></div>
        <div class="hint"><button type="button" class="linkish" id="q-more">+ Dodaj opis</button> · <label class="linkish" for="q-file" tabindex="0">+ Dodaj privitak</label><input type="file" id="q-file" multiple hidden> <span class="drop-hint">ili povuci datoteke ovamo</span></div>
    </form>

    <section class="summary" id="summary"></section>

    <div class="bar">
        <div class="seg" id="scope" role="group" aria-label="Prikaz">
            <button data-s="mine" aria-pressed="true">Za mene<span class="c"></span></button>
            <button data-s="sent" aria-pressed="false">Poslao/la sam<span class="c"></span></button>
            <button data-s="team" aria-pressed="false">Moj odjel<span class="c"></span></button>
        </div>
        <span class="filter-note" id="fnote"></span>
        <span class="sp"></span>
        <div class="seg" id="view" role="group" aria-label="Izgled">
            <button data-v="board" aria-pressed="true">Ploča</button>
            <button data-v="list" aria-pressed="false">Popis</button>
        </div>
    </div>

    <section id="out"><div class="loading">Učitavam zadatke…</div></section>
</main>

<div id="drawer-root"></div>
<div class="toast" id="toast" hidden></div>

<script>window.ZADACI = {!! json_encode($boot) !!};</script>
<script src="{{ asset('js/zadaci.js') }}?v={{ @filemtime(public_path('js/zadaci.js')) }}"></script>
</body>
</html>
