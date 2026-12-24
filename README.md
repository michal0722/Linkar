# Linkář: jízdní řády PID do telefonu

Řády linek, odjezdy ze zastávek a vyhledávání spojení. Funguje offline, data se obnovují každý den.

## Zprovoznění (jednou, nejlépe na počítači)

1. Na github.com si založte účet a nový **veřejný** repozitář, třeba `linkar`. Hlavní větev musí být `main`.
2. V repozitáři otevřete **Settings > Pages** a u **Source** vyberte **GitHub Actions**.
3. Na hlavní stránce repozitáře zvolte **Add file > Upload files** a přetáhněte tam složku `web` a soubory `build.py` a `README.md`. Potvrďte **Commit changes**.
4. Zvolte **Add file > Create new file**, jako název napište `.github/workflows/aktualizace.yml` a vložte obsah stejnojmenného souboru z tohoto balíčku. Složka `.github` je skrytá, proto se nahrává zvlášť. Potvrďte.
5. V záložce **Actions** počkejte na zelenou fajfku. Adresa aplikace je `https://VASE-JMENO.github.io/linkar/`.
6. Otevřete ji na Androidu v Chromu a v nabídce ⋮ zvolte **Přidat na plochu / Instalovat aplikaci**.

## Jak chodí aktualizace

GitHub každé ráno stáhne nová data PID a převede je. Aplikace si je po otevření stáhne sama. Na mobilních datech se nejdřív zeptá (asi 1 MB).
Jeden soubor platí 14 dní, takže pár dní bez internetu nevadí.

GitHub u repozitářů bez změn po 60 dnech vypíná plánované úlohy. Skript se tomu snaží předejít. Kdyby přišel e-mail o vypnutí, stačí v záložce Actions kliknout na **Enable workflow**.

## Co aplikace neumí

- Zpoždění a polohy vozů, výluky vyhlášené po vydání dat.
- Garantované přestupy: počítá s běžným časem na přestup, i když by přípoj počkal.
- Doba chůze je odhad podle vzdušné vzdálenosti, ne skutečná trasa.
- Spojení mimo síť PID.

## Licence

Data: Pražská integrovaná doprava (ROPID), https://pid.cz/o-systemu/opendata/, CC BY 4.0, upraveno (převod formátu, časy na celé minuty).
Písmo Sofia Sans: SIL Open Font License, viz `web/font-LICENSE.txt`.
