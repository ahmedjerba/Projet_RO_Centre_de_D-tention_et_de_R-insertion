import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import createPlotlyComponent from "react-plotly.js/factory";
import Plotly from "plotly.js-dist-min";
import Papa from "papaparse";
import "./Module3.css";

const Plot = createPlotlyComponent(Plotly);

const API = "/api/module_3";
// Colonnes affichées dans l'aperçu CSV : au-delà, le tableau demanderait un
// défilement horizontal dans la carte d'import.
const APERCU_COLONNES_MAX = 10;

const TYPES_IMPORT = [
    { value: "aliments", label: "Aliments — aliments.csv" },
    { value: "regimes", label: "Régimes — regimes.csv" },
    { value: "residents_regime", label: "Résidents — residents_regime.csv" },
];

const ONGLETS = [
    { id: "quantites", label: "Quantités" },
    { id: "couts", label: "Coûts" },
    { id: "nutrition", label: "Nutrition" },
    { id: "stock", label: "Stocks" },
    { id: "demande", label: "Demande" },
];

const LIBELLES_NUTRIMENTS = {
    calories: "Calories (kcal)",
    proteines: "Protéines (g)",
    glucides: "Glucides (g)",
    lipides: "Lipides (g)",
    fer: "Fer (mg)",
};

const PALETTE = [
    "#0f766e",
    "#2563eb",
    "#b45309",
    "#7c3aed",
    "#be123c",
    "#0891b2",
    "#4d7c0f",
    "#c2410c",
];

const STATUTS = {
    optimal: { libelle: "Optimal", classe: "ok" },
    infeasible: { libelle: "Infaisable", classe: "danger" },
    time_limit: { libelle: "Time limit", classe: "warning" },
    error: { libelle: "Erreur", classe: "danger" },
};

const FORMAT_MONNAIE = new Intl.NumberFormat("fr-FR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
});
const FORMAT_NOMBRE = new Intl.NumberFormat("fr-FR", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
});
const FORMAT_NOMBRE_2 = new Intl.NumberFormat("fr-FR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
});
const FORMAT_ENTIER = new Intl.NumberFormat("fr-FR", {
    maximumFractionDigits: 0,
});
const FORMAT_POURCENTAGE = new Intl.NumberFormat("fr-FR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    signDisplay: "always",
});

function formaterMonnaie(valeur) {
    if (valeur === null || valeur === undefined || valeur === "") return "—";
    const nombre = Number(valeur);
    return Number.isFinite(nombre) ? `${FORMAT_MONNAIE.format(nombre)} €` : "—";
}

function formaterNombre(valeur, formateur = FORMAT_NOMBRE) {
    if (valeur === null || valeur === undefined || valeur === "") return "—";
    const nombre = Number(valeur);
    return Number.isFinite(nombre) ? formateur.format(nombre) : "—";
}

function formaterPourcentage(valeur) {
    if (valeur === null || valeur === undefined || valeur === "") return "—";
    const nombre = Number(valeur);
    return Number.isFinite(nombre) ? `${FORMAT_POURCENTAGE.format(nombre)} %` : "—";
}

function capitaliser(texte) {
    const valeur = String(texte ?? "");
    return valeur ? valeur.charAt(0).toUpperCase() + valeur.slice(1) : "";
}

function libelleNutriment(nutriment) {
    return LIBELLES_NUTRIMENTS[nutriment] || capitaliser(nutriment);
}

async function apiJson(url, options = {}) {
    let reponse;
    try {
        reponse = await fetch(url, options);
    } catch {
        throw new Error(
            "Impossible de joindre le serveur Flask. Vérifiez qu'il est lancé sur le port 5000."
        );
    }

    let donnees;
    try {
        donnees = await reponse.json();
    } catch {
        throw new Error(`Réponse illisible du serveur (HTTP ${reponse.status}).`);
    }

    if (!reponse.ok) {
        const erreur = new Error(
            donnees?.message || `Erreur HTTP ${reponse.status} renvoyée par le serveur.`
        );
        erreur.status = reponse.status;
        erreur.payload = donnees;
        throw erreur;
    }
    return donnees;
}

function telecharger(contenu, nomFichier, typeMime) {
    const blob = new Blob([contenu], { type: typeMime });
    const url = URL.createObjectURL(blob);
    const lien = document.createElement("a");
    lien.href = url;
    lien.download = nomFichier;
    document.body.appendChild(lien);
    lien.click();
    lien.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function usePrefersDarkMode() {
    const lirePreference = () =>
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches;

    const [sombre, setSombre] = useState(lirePreference);

    useEffect(() => {
        if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
            return undefined;
        }
        const requete = window.matchMedia("(prefers-color-scheme: dark)");
        const changer = (evenement) => setSombre(evenement.matches);
        if (typeof requete.addEventListener === "function") {
            requete.addEventListener("change", changer);
            return () => requete.removeEventListener("change", changer);
        }
        requete.addListener(changer);
        return () => requete.removeListener(changer);
    }, []);

    return sombre;
}

function creerDisposition(titre, theme, extra = {}) {
    const base = {
        autosize: true,
        title: {
            text: titre,
            x: 0.01,
            xanchor: "left",
            font: { size: 16, color: theme.texte },
        },
        margin: { l: 64, r: 30, t: 54, b: 120 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: {
            family: 'system-ui, "Segoe UI", Roboto, sans-serif',
            size: 12,
            color: theme.texte,
        },
        legend: {
            orientation: "h",
            x: 0,
            y: -0.2,
            font: { size: 11, color: theme.texte },
        },
        xaxis: {
            automargin: true,
            gridcolor: theme.grille,
            zeroline: false,
            tickangle: -35,
            tickfont: { size: 11 },
        },
        yaxis: {
            automargin: true,
            gridcolor: theme.grille,
            zeroline: false,
            tickfont: { size: 11 },
        },
        hoverlabel: { font: { size: 12 } },
    };

    const fusion = { ...base, ...extra };
    fusion.title = { ...base.title, ...(extra.title || {}) };
    fusion.margin = { ...base.margin, ...(extra.margin || {}) };
    fusion.legend = { ...base.legend, ...(extra.legend || {}) };
    fusion.xaxis = { ...base.xaxis, ...(extra.xaxis || {}) };
    fusion.yaxis = { ...base.yaxis, ...(extra.yaxis || {}) };
    return fusion;
}

function GraphiquePlot({ donnees, disposition, hauteur = 440, etiquette }) {
    return (
        <div className="m3-plot" role="img" aria-label={etiquette || "Graphique des résultats"}>
            <Plot
                data={donnees}
                layout={{ ...disposition, autosize: true }}
                useResizeHandler
                style={{ width: "100%", height: hauteur }}
                config={{
                    responsive: true,
                    displaylogo: false,
                    modeBarButtonsToRemove: ["lasso2d", "select2d"],
                }}
            />
        </div>
    );
}

function BadgeStatut({ statut }) {
    const configuration = STATUTS[statut] || {
        libelle: statut || "Inconnu",
        classe: "neutral",
    };
    return (
        <span className={`m3-badge m3-badge--${configuration.classe}`}>
            {configuration.libelle}
        </span>
    );
}

function EnteteTriable({ colonne, libelle, tri, onChange }) {
    const actif = tri.colonne === colonne;
    const ariaSort = actif ? (tri.sens === "asc" ? "ascending" : "descending") : "none";
    return (
        <th scope="col" aria-sort={ariaSort}>
            <button
                type="button"
                className="m3-sort"
                onClick={() => onChange(colonne)}
                title={`Trier par ${libelle.toLowerCase()}`}
            >
                {libelle}
                <span className="m3-sort-icon" aria-hidden="true">
                    {actif ? (tri.sens === "asc" ? "▲" : "▼") : "↕"}
                </span>
            </button>
        </th>
    );
}

function MessageVide({ children }) {
    return <p className="m3-empty">{children}</p>;
}

export default function Module3() {
    const [scenarios, setScenarios] = useState([]);
    const [scenariosLoading, setScenariosLoading] = useState(true);
    const [scenariosError, setScenariosError] = useState("");
    const [nomScenario, setNomScenario] = useState("");

    const [sante, setSante] = useState(null);
    const [santeLoading, setSanteLoading] = useState(true);
    const [santeError, setSanteError] = useState("");

    const [resultat, setResultat] = useState(null);
    const [execution, setExecution] = useState(false);
    const [erreurExecution, setErreurExecution] = useState("");

    const [ongletActif, setOngletActif] = useState("quantites");
    const [regimeFiltre, setRegimeFiltre] = useState("all");
    const [tri, setTri] = useState({ colonne: "id_regime", sens: "asc" });
    const [regimeNutrition, setRegimeNutrition] = useState("");
    const [produitDemande, setProduitDemande] = useState("");

    const [comparaison, setComparaison] = useState([]);
    const [comparaisonEnCours, setComparaisonEnCours] = useState(false);
    const [comparaisonProgression, setComparaisonProgression] = useState(0);
    const [comparaisonErreur, setComparaisonErreur] = useState("");

    const [typeImport, setTypeImport] = useState("aliments");
    const [fichierImport, setFichierImport] = useState(null);
    const [apercu, setApercu] = useState({
        champs: [],
        champsTotal: 0,
        lignes: [],
    });
    const [apercuEnCours, setApercuEnCours] = useState(false);
    const [apercuErreur, setApercuErreur] = useState("");
    const [importEnCours, setImportEnCours] = useState(false);
    const [importMessage, setImportMessage] = useState("");
    const [importErreur, setImportErreur] = useState("");
    const inputFichierRef = useRef(null);

    const sombre = usePrefersDarkMode();
    const theme = useMemo(
        () => ({
            texte: sombre ? "#e2e8f0" : "#1f2937",
            grille: sombre ? "#334155" : "#e2e8f0",
        }),
        [sombre]
    );

    // Le chargement initial est piloté par l'état `scenariosLoading` (true au
    // montage) : le chargeur ne change donc pas d'état avant son premier await,
    // ce qui évite un rendu en cascade dans l'effet de montage.
    const chargerScenarios = useCallback(async () => {
        try {
            const donnees = await apiJson(`${API}/scenarios`);
            if (!Array.isArray(donnees)) {
                throw new Error("Format de réponse inattendu pour la liste des scénarios.");
            }
            setScenarios(donnees);
            setScenariosError("");
            setNomScenario((precedent) => {
                if (donnees.some((scenario) => scenario.nom === precedent)) return precedent;
                return (
                    donnees.find((scenario) => scenario.nom === "base")?.nom ??
                    donnees[0]?.nom ??
                    ""
                );
            });
        } catch (erreur) {
            setScenarios([]);
            setScenariosError(erreur.message);
        } finally {
            setScenariosLoading(false);
        }
    }, []);

    const chargerSante = useCallback(async () => {
        try {
            const donnees = await apiJson(`${API}/health`);
            setSante(donnees);
            setSanteError("");
        } catch (erreur) {
            setSanteError(erreur.message);
        } finally {
            setSanteLoading(false);
        }
    }, []);

    useEffect(() => {
        // Chargement initial des données au montage. Les deux chargeurs sont
        // asynchrones : leur premier `await` précède tout setState, donc aucun
        // rendu en cascade n'est déclenché. La règle du compilateur React ne
        // modélise pas ce cas et signale l'appel de façon conservatrice.
        /* eslint-disable react-hooks/set-state-in-effect */
        chargerScenarios();
        chargerSante();
        /* eslint-enable react-hooks/set-state-in-effect */
    }, [chargerScenarios, chargerSante]);

    const scenarioSelectionne = useMemo(
        () => scenarios.find((scenario) => scenario.nom === nomScenario) || null,
        [scenarios, nomScenario]
    );

    const executerScenario = async (preset) => {
        if (!preset) {
            throw new Error("Aucun scénario n'est sélectionné.");
        }
        const parametres = new URLSearchParams();
        parametres.set("nom", preset.nom);
        parametres.set("facteur_prix", String(preset.facteur_prix ?? 1));
        const rupture = Array.isArray(preset.rupture)
            ? preset.rupture.join(",")
            : String(preset.rupture ?? "");
        if (rupture.trim()) parametres.set("rupture", rupture.trim());

        const donnees = await apiJson(`${API}/run?${parametres.toString()}`);
        if (donnees?.status === "error") {
            throw new Error(donnees.message || "Le solveur a renvoyé une erreur.");
        }
        return donnees;
    };

    const lancerOptimisation = async () => {
        if (!scenarioSelectionne || execution || comparaisonEnCours) return;
        setExecution(true);
        setErreurExecution("");
        setResultat(null);
        try {
            const donnees = await executerScenario(scenarioSelectionne);
            setResultat(donnees);
        } catch (erreur) {
            setErreurExecution(erreur.message);
        } finally {
            setExecution(false);
        }
    };

    const lancerComparaison = async () => {
        if (execution || comparaisonEnCours) return;
        const nomsAttendus = ["base", "S1", "S2"];
        const presets = nomsAttendus
            .map((nom) =>
                scenarios.find(
                    (scenario) => String(scenario.nom).toLowerCase() === nom.toLowerCase()
                )
            )
            .filter(Boolean);

        if (presets.length < 3) {
            setComparaisonErreur(
                "Les scénarios Base, S1 et S2 doivent être disponibles dans /scenarios pour lancer la comparaison."
            );
            setComparaison([]);
            return;
        }

        setComparaisonEnCours(true);
        setComparaisonErreur("");
        setComparaison([]);
        setComparaisonProgression(0);
        const resultats = [];

        try {
            for (let index = 0; index < presets.length; index += 1) {
                setComparaisonProgression(index + 1);
                const preset = presets[index];
                try {
                    const donnees = await executerScenario(preset);
                    resultats.push({ ...donnees, _preset: preset });
                } catch (erreur) {
                    resultats.push({
                        status: "error",
                        message: erreur.message,
                        scenario: {
                            nom: preset.nom,
                            facteur_prix: preset.facteur_prix,
                            rupture: [],
                        },
                        plan_repas: [],
                        cout_par_regime: [],
                        demande_alimentaire: [],
                        apports: [],
                        stock_utilisation: [],
                        warnings: [],
                        iis: [],
                        _preset: preset,
                    });
                }
                setComparaison([...resultats]);
            }
        } finally {
            setComparaisonEnCours(false);
        }
    };

    const changerTri = (colonne) => {
        setTri((precedent) =>
            precedent.colonne === colonne
                ? {
                    colonne,
                    sens: precedent.sens === "asc" ? "desc" : "asc",
                }
                : { colonne, sens: "asc" }
        );
    };

    const lireFichier = (fichier) => {
        setFichierImport(fichier);
        setApercu({ champs: [], champsTotal: 0, lignes: [] });
        setApercuErreur("");
        setImportMessage("");
        setImportErreur("");

        if (!fichier) return;

        if (!fichier.name.toLowerCase().endsWith(".csv")) {
            setApercuErreur("Le fichier sélectionné n'a pas l'extension .csv.");
            return;
        }

        setApercuEnCours(true);
        Papa.parse(fichier, {
            header: true,
            skipEmptyLines: true,
            preview: 5,
            complete: (resultatPapa) => {
                const champsComplets =
                    resultatPapa.meta?.fields?.filter(Boolean) ||
                    (resultatPapa.data?.[0] ? Object.keys(resultatPapa.data[0]) : []);
                setApercu({
                    champs: champsComplets.slice(0, APERCU_COLONNES_MAX),
                    champsTotal: champsComplets.length,
                    lignes: (resultatPapa.data || []).slice(0, 5),
                });
                if (resultatPapa.errors?.length) {
                    setApercuErreur(
                        `Aperçu partiel : ${resultatPapa.errors[0].message || "CSV irrégulier"}.`
                    );
                }
                setApercuEnCours(false);
            },
            error: (erreur) => {
                setApercuErreur(`Impossible de lire le CSV : ${erreur.message}`);
                setApercuEnCours(false);
            },
        });
    };

    const surChangementFichier = (evenement) => {
        const fichier = evenement.target.files?.[0] || null;
        lireFichier(fichier);
    };

    const retirerFichier = () => {
        lireFichier(null);
        if (inputFichierRef.current) inputFichierRef.current.value = "";
    };

    const envoyerFichier = async () => {
        if (!fichierImport || importEnCours) return;
        if (!fichierImport.name.toLowerCase().endsWith(".csv")) {
            setImportErreur("Seuls les fichiers portant l'extension .csv sont acceptés.");
            return;
        }
        setImportEnCours(true);
        setImportErreur("");
        setImportMessage("");
        const formulaire = new FormData();
        formulaire.append("file", fichierImport);
        formulaire.append("type", typeImport);

        try {
            const donnees = await apiJson(`${API}/upload`, {
                method: "POST",
                body: formulaire,
            });
            const nombreLignes =
                donnees?.nb_lignes ?? donnees?.lignes ?? donnees?.nbLignes ?? "?";
            setImportMessage(
                `${donnees?.message || "Import réussi"} ${nombreLignes} ligne(s) importée(s).${donnees?.sauvegarde ? ` Sauvegarde : ${donnees.sauvegarde}.` : ""
                }`
            );
            // Les fichiers importés peuvent changer l'état des entrées : on
            // rafraîchit le panneau « Interconnexions » sans bloquer l'utilisateur.
            chargerSante();
        } catch (erreur) {
            setImportErreur(erreur.message);
        } finally {
            setImportEnCours(false);
        }
    };

    const donneesResultat = useMemo(() => {
        const brut = resultat;
        return {
            plan: brut?.plan_repas ?? [],
            coutsRegime: brut?.cout_par_regime ?? [],
            apports: brut?.apports ?? [],
            demande: brut?.demande_alimentaire ?? [],
            stocks: brut?.stock_utilisation ?? [],
            warnings: brut?.warnings ?? [],
            iis: brut?.iis ?? [],
            statut: brut?.status ?? "",
            scenario: brut?.scenario ?? {},
            message: brut?.message ?? "",
        };
    }, [resultat]);

    const {
        plan,
        coutsRegime,
        apports,
        demande,
        stocks,
        warnings,
        iis,
        statut,
        scenario: scenarioResultat,
        message: messageResultat,
    } = donneesResultat;

    const nombreResidents = useMemo(
        () =>
            coutsRegime.reduce(
                (somme, ligne) => somme + (Number(ligne.pop) || 0),
                0
            ),
        [coutsRegime]
    );

    const nomsRegimes = useMemo(() => {
        const correspondance = {};
        coutsRegime.forEach((ligne) => {
            correspondance[ligne.id_regime] = ligne.nom || ligne.id_regime;
        });
        plan.forEach((ligne) => {
            if (!correspondance[ligne.id_regime]) {
                correspondance[ligne.id_regime] = ligne.id_regime;
            }
        });
        return correspondance;
    }, [coutsRegime, plan]);

    const nomsAliments = useMemo(() => {
        const correspondance = {};
        plan.forEach((ligne) => {
            correspondance[ligne.id_aliment] = ligne.nom || ligne.id_aliment;
        });
        return correspondance;
    }, [plan]);

    const optionsRegimes = useMemo(
        () =>
            Array.from(
                new Set([
                    ...coutsRegime.map((ligne) => ligne.id_regime),
                    ...plan.map((ligne) => ligne.id_regime),
                ])
            ),
        [coutsRegime, plan]
    );

    // Si le scénario courant ne contient plus le régime filtré, on revient à
    // « Tous les régimes » plutôt que d'afficher un tableau vide.
    const regimeFiltreEffectif =
        regimeFiltre === "all" || optionsRegimes.includes(regimeFiltre)
            ? regimeFiltre
            : "all";

    const lignesPlan = useMemo(() => {
        const copie = plan.filter(
            (ligne) =>
                regimeFiltreEffectif === "all" ||
                ligne.id_regime === regimeFiltreEffectif
        );
        const { colonne, sens } = tri;
        const signe = sens === "asc" ? 1 : -1;
        const colonnesNumeriques = new Set([
            "quantite_kg_par_repas",
            "cout_par_repas",
        ]);

        copie.sort((a, b) => {
            if (colonnesNumeriques.has(colonne)) {
                return (
                    ((Number(a[colonne]) || 0) - (Number(b[colonne]) || 0)) * signe
                );
            }
            return (
                String(a[colonne] ?? "").localeCompare(String(b[colonne] ?? ""), "fr", {
                    numeric: true,
                    sensitivity: "base",
                }) * signe
            );
        });
        return copie;
    }, [plan, regimeFiltreEffectif, tri]);

    const regimesNutrition = useMemo(
        () => Array.from(new Set(apports.map((ligne) => ligne.id_regime))),
        [apports]
    );

    const regimeNutritionAffiche = regimesNutrition.includes(regimeNutrition)
        ? regimeNutrition
        : regimesNutrition[0] || "";

    const apportsRegime = useMemo(
        () =>
            apports.filter((ligne) => ligne.id_regime === regimeNutritionAffiche),
        [apports, regimeNutritionAffiche]
    );

    const produitsDemande = useMemo(() => {
        const totaux = new Map();
        demande.forEach((ligne) => {
            const quantite = Number(ligne.quantite_demandee) || 0;
            totaux.set(ligne.id_produit, (totaux.get(ligne.id_produit) || 0) + quantite);
        });
        return Array.from(totaux.entries())
            .filter(([, quantite]) => quantite > 1e-12)
            .sort((a, b) => b[1] - a[1])
            .map(([idProduit]) => idProduit);
    }, [demande]);

    const produitDemandeAffiche = produitsDemande.includes(produitDemande)
        ? produitDemande
        : produitsDemande[0] || "";

    const donneesQuantites = useMemo(() => {
        if (!plan.length) return [];
        const aliments = Array.from(new Set(plan.map((ligne) => ligne.nom)));
        const totauxAliments = new Map();
        plan.forEach((ligne) => {
            totauxAliments.set(
                ligne.nom,
                (totauxAliments.get(ligne.nom) || 0) +
                (Number(ligne.quantite_kg_par_repas) || 0)
            );
        });
        aliments.sort(
            (a, b) =>
                (totauxAliments.get(b) || 0) - (totauxAliments.get(a) || 0) ||
                a.localeCompare(b, "fr")
        );
        const regimes = Array.from(new Set(plan.map((ligne) => ligne.id_regime)));

        return regimes.map((idRegime, index) => ({
            type: "bar",
            name: `${idRegime} — ${nomsRegimes[idRegime] || idRegime}`,
            x: aliments,
            y: aliments.map((nom) =>
                plan
                    .filter(
                        (ligne) => ligne.id_regime === idRegime && ligne.nom === nom
                    )
                    .reduce(
                        (somme, ligne) => somme + (Number(ligne.quantite_kg_par_repas) || 0),
                        0
                    )
            ),
            marker: { color: PALETTE[index % PALETTE.length] },
            hovertemplate: "%{x}<br>%{y:.3f} kg/repas<extra>%{fullData.name}</extra>",
        }));
    }, [plan, nomsRegimes]);

    const donneesCouts = useMemo(() => {
        if (!coutsRegime.length) return [];
        return [
            {
                type: "bar",
                name: "Coût par repas",
                x: coutsRegime.map(
                    (ligne) => `${ligne.id_regime} — ${ligne.nom || ligne.id_regime}`
                ),
                y: coutsRegime.map((ligne) => Number(ligne.cout) || 0),
                marker: {
                    color: coutsRegime.map(
                        (_, index) => PALETTE[index % PALETTE.length]
                    ),
                },
                text: coutsRegime.map((ligne) => formaterMonnaie(ligne.cout)),
                textposition: "outside",
                cliponaxis: false,
                hovertemplate:
                    "%{x}<br>Coût par repas : %{y:.2f} €<extra>%{fullData.name}</extra>",
            },
        ];
    }, [coutsRegime]);

    // Les nutriments ont des unités très différentes (kcal, g, mg) : si toutes
    // les bornes minimales sont renseignées, on exprime les apports en % de ce
    // minimum pour rendre les cinq nutriments lisibles sur un même graphique.
    const nutritionNormalisee = useMemo(
        () =>
            apportsRegime.length > 0 &&
            apportsRegime.every((ligne) => {
                const minimum = ligne.borne_min;
                return (
                    minimum !== null &&
                    minimum !== undefined &&
                    minimum !== "" &&
                    Number(minimum) > 0
                );
            }),
        [apportsRegime]
    );

    const donneesNutrition = useMemo(() => {
        if (!apportsRegime.length) return [];
        const libelles = apportsRegime.map((ligne) =>
            libelleNutriment(ligne.nutriment)
        );
        const normaliser = (valeur) => {
            if (valeur === null || valeur === undefined || valeur === "") return null;
            const nombre = Number(valeur);
            return Number.isFinite(nombre) ? nombre : null;
        };

        const lignes = apportsRegime.map((ligne) => {
            const minimum = normaliser(ligne.borne_min);
            const maximum = normaliser(ligne.borne_max);
            const apport = normaliser(ligne.apport) ?? 0;
            const echelle = nutritionNormalisee && minimum !== null && minimum > 0;
            return {
                ...ligne,
                minimum,
                maximum,
                apport,
                echelle,
                apportRelatif: echelle ? (apport / minimum) * 100 : apport,
                minimumRelatif: echelle ? 100 : minimum,
                maximumRelatif:
                    echelle && maximum !== null ? (maximum / minimum) * 100 : maximum,
            };
        });

        return [
            {
                type: "bar",
                name: "Apport",
                x: libelles,
                y: lignes.map((ligne) => ligne.apportRelatif),
                customdata: lignes.map((ligne) => [
                    ligne.apport,
                    ligne.minimum,
                    ligne.maximum,
                ]),
                marker: { color: "#0f766e" },
                hovertemplate: nutritionNormalisee
                    ? "%{x}<br>Apport : %{customdata[0]:.2f}<br>Minimum : %{customdata[1]:.2f}<br>Maximum : %{customdata[2]:.2f}<br>Soit %{y:.1f} % du minimum<extra></extra>"
                    : "%{x}<br>Apport : %{y:.2f}<extra></extra>",
            },
            {
                type: "scatter",
                mode: "lines+markers",
                name: nutritionNormalisee ? "Borne min (100 %)" : "Borne min",
                x: libelles,
                y: lignes.map((ligne) => ligne.minimumRelatif),
                customdata: lignes.map((ligne) => [ligne.minimum]),
                connectgaps: false,
                line: { color: "#b45309", dash: "dash", width: 2 },
                marker: { size: 7, color: "#b45309" },
                hovertemplate: nutritionNormalisee
                    ? "Minimum requis : %{customdata[0]:.2f} (100 %)<extra></extra>"
                    : "Borne min : %{y:.2f}<extra></extra>",
            },
            {
                type: "scatter",
                mode: "lines+markers",
                name: "Borne max",
                x: libelles,
                y: lignes.map((ligne) => ligne.maximumRelatif),
                customdata: lignes.map((ligne) => [ligne.maximum]),
                connectgaps: false,
                fill: "tonexty",
                fillcolor: "rgba(5, 150, 105, 0.10)",
                line: { color: "#059669", dash: "dash", width: 2 },
                marker: { size: 7, color: "#059669" },
                hovertemplate: nutritionNormalisee
                    ? "Maximum autorisé : %{customdata[0]:.2f} (%{y:.1f} % du minimum)<extra></extra>"
                    : "Borne max : %{y:.2f}<extra></extra>",
            },
        ];
    }, [apportsRegime, nutritionNormalisee]);

    const donneesStock = useMemo(() => {
        const lignes = stocks
            .filter((ligne) => ligne.stock !== null && ligne.stock !== undefined)
            .map((ligne) => ({
                ...ligne,
                nom:
                    nomsAliments[ligne.id_aliment] ||
                    ligne.id_aliment ||
                    "Aliment inconnu",
                utilise: Number(ligne.utilise) || 0,
                stock: Number(ligne.stock) || 0,
            }))
            .sort((a, b) => b.utilise - a.utilise || a.nom.localeCompare(b.nom, "fr"));

        if (!lignes.length) return [];
        return [
            {
                type: "bar",
                name: "Utilisé",
                x: lignes.map((ligne) => ligne.nom),
                y: lignes.map((ligne) => ligne.utilise),
                marker: { color: "#2563eb" },
                hovertemplate:
                    "%{x}<br>Utilisé : %{y:.3f} kg<extra></extra>",
            },
            {
                type: "bar",
                name: "Stock disponible",
                x: lignes.map((ligne) => ligne.nom),
                y: lignes.map((ligne) => ligne.stock),
                marker: { color: "#94a3b8" },
                hovertemplate:
                    "%{x}<br>Stock : %{y:.3f} kg<extra></extra>",
            },
        ];
    }, [stocks, nomsAliments]);

    const donneesDemande = useMemo(() => {
        if (!produitDemandeAffiche) return [];
        const lignes = demande
            .filter((ligne) => ligne.id_produit === produitDemandeAffiche)
            .sort((a, b) =>
                String(a.periode).localeCompare(String(b.periode), "fr", {
                    numeric: true,
                })
            );
        if (!lignes.length) return [];
        return [
            {
                type: "scatter",
                mode: "lines+markers",
                name: `Demande ${produitDemandeAffiche}`,
                x: lignes.map((ligne) => ligne.periode),
                y: lignes.map((ligne) => Number(ligne.quantite_demandee) || 0),
                line: { color: "#7c3aed", width: 2 },
                marker: { size: 7, color: "#7c3aed" },
                fill: "tozeroy",
                fillcolor: "rgba(124, 58, 237, 0.12)",
                hovertemplate:
                    "Période %{x}<br>%{y:.3f} kg<extra></extra>",
            },
        ];
    }, [demande, produitDemandeAffiche]);

    const lignesComparaison = useMemo(() => {
        const resultatBase = comparaison.find(
            (ligne) =>
                String(ligne.scenario?.nom || ligne._preset?.nom || "").toLowerCase() ===
                "base"
        );
        const baseJournalier = Number(resultatBase?.cout_journalier);

        // Aliments réellement utilisés (quantité > 0) dans le plan de base.
        const planBase = Array.isArray(resultatBase?.plan_repas)
            ? resultatBase.plan_repas
            : [];
        const alimentsBase = new Set(
            planBase
                .filter((ligne) => Number(ligne.quantite_kg_par_repas) > 1e-9)
                .map((ligne) => ligne.id_aliment)
        );
        const nomsParAliment = {};
        planBase.forEach((ligne) => {
            nomsParAliment[ligne.id_aliment] = ligne.nom || ligne.id_aliment;
        });

        const formaterListeAliments = (identifiants) => {
            const noms = identifiants.map(
                (identifiant) => nomsParAliment[identifiant] || identifiant
            );
            if (noms.length <= 3) return noms.join(", ");
            return `${noms.slice(0, 3).join(", ")} +${noms.length - 3}`;
        };

        return comparaison.map((ligne) => {
            const preset = ligne._preset || {};
            const scenario = ligne.scenario || {};
            const journalier = Number(ligne.cout_journalier);
            const ecart =
                Number.isFinite(journalier) &&
                    Number.isFinite(baseJournalier) &&
                    baseJournalier > 0
                    ? ((journalier - baseJournalier) / baseJournalier) * 100
                    : null;
            const estBase =
                String(scenario.nom || preset.nom || "").toLowerCase() === "base";
            const rupture = Array.isArray(scenario.rupture)
                ? scenario.rupture.filter(Boolean)
                : [];
            const prix = Number(preset.facteur_prix ?? scenario.facteur_prix ?? 1);

            // Aliments entrés / sortis du plan par rapport à la base.
            const planScenario = Array.isArray(ligne.plan_repas)
                ? ligne.plan_repas
                : [];
            planScenario.forEach((item) => {
                nomsParAliment[item.id_aliment] =
                    nomsParAliment[item.id_aliment] || item.nom || item.id_aliment;
            });
            const alimentsScenario = new Set(
                planScenario
                    .filter((item) => Number(item.quantite_kg_par_repas) > 1e-9)
                    .map((item) => item.id_aliment)
            );
            const ajoutes = [...alimentsScenario].filter(
                (identifiant) => !alimentsBase.has(identifiant)
            );
            const retires = [...alimentsBase].filter(
                (identifiant) => !alimentsScenario.has(identifiant)
            );

            let alimentsModifies = "—";
            if (estBase) {
                alimentsModifies = "Référence";
            } else if (ajoutes.length || retires.length) {
                const morceaux = [];
                if (ajoutes.length) {
                    morceaux.push(`+ ${formaterListeAliments(ajoutes)}`);
                }
                if (retires.length) {
                    morceaux.push(`− ${formaterListeAliments(retires)}`);
                }
                alimentsModifies = morceaux.join(" · ");
            } else if (ligne.status === "optimal") {
                alimentsModifies = "Aucune substitution";
            } else if (rupture.length) {
                alimentsModifies = `Rupture : ${rupture.join(", ")}`;
            } else if (Math.abs(prix - 1) > 1e-9) {
                alimentsModifies = `Prix ×${FORMAT_NOMBRE_2.format(prix)}`;
            }

            return {
                cle: `${scenario.nom || preset.nom || "scenario"}-${preset.facteur_prix}-${preset.rupture}`,
                nom: scenario.nom || preset.nom || "Scénario",
                label: preset.label || scenario.nom || preset.nom || "Scénario",
                statut: ligne.status || "error",
                journalier,
                total: Number(ligne.cout_total),
                ecart,
                estBase,
                alimentsModifies,
                message: ligne.message || "",
            };
        });
    }, [comparaison]);

    const donneesComparaison = useMemo(() => {
        const valides = lignesComparaison.filter((ligne) =>
            Number.isFinite(ligne.journalier)
        );
        if (!valides.length) return [];

        // Le coût total de l'horizon est déjà dans le tableau : le graphique se
        // concentre sur le coût journalier. Chaque scénario est comparé à une barre
        // de référence constante (coût du scénario Base).
        const baseJournalier = lignesComparaison.find((ligne) => ligne.estBase)
            ?.journalier;
        const traces = [];

        if (Number.isFinite(baseJournalier)) {
            traces.push({
                type: "bar",
                name: "Base (référence)",
                x: valides.map((ligne) => ligne.label),
                y: valides.map(() => baseJournalier),
                marker: { color: "#94a3b8" },
                opacity: 0.55,
                hovertemplate:
                    "Référence Base<br>Coût journalier : %{y:.2f} €<extra></extra>",
            });
        }

        traces.push({
            type: "bar",
            name: "Coût journalier",
            x: valides.map((ligne) => ligne.label),
            y: valides.map((ligne) => ligne.journalier),
            marker: {
                color: valides.map((ligne) => (ligne.estBase ? "#0f766e" : "#2dd4bf")),
            },
            text: valides.map((ligne) => formaterMonnaie(ligne.journalier)),
            textposition: "outside",
            cliponaxis: false,
            hovertemplate: "%{x}<br>Coût journalier : %{y:.2f} €<extra></extra>",
        });

        return traces;
    }, [lignesComparaison]);

    const fichiersRequis = sante?.fichiers_requis || {};
    const interconnexions = sante?.interconnexions || {
        module_1:
            sante?.fichiers_optionnels?.["module_1/residents_affectes.csv"] ?? false,
        module_6: sante?.fichiers_optionnels?.["module_6/stocks.csv"] ?? false,
    };

    const aDesResultats =
        plan.length > 0 || coutsRegime.length > 0 || apports.length > 0;

    const suffixeExport = String(
        scenarioResultat?.nom || nomScenario || "base"
    ).replace(/[^a-zA-Z0-9_-]+/g, "_");

    const exporterCSV = () => {
        if (!plan.length) return;
        const entetes = [
            "id_regime",
            "id_aliment",
            "nom",
            "quantite_kg_par_repas",
            "cout_par_repas",
        ];
        const lignes = plan.map((ligne) =>
            entetes.map((entete) => {
                const valeur = ligne[entete];
                return `"${String(valeur ?? "").replace(/"/g, '""')}"`;
            })
        );
        const contenu = `\uFEFF${[entetes, ...lignes]
            .map((ligne) => ligne.join(";"))
            .join("\r\n")}`;
        telecharger(
            contenu,
            `module3_plan_repas_${suffixeExport}.csv`,
            "text/csv;charset=utf-8;"
        );
    };

    const exporterJSON = () => {
        if (!resultat) return;
        telecharger(
            JSON.stringify(resultat, null, 2),
            `module3_resultat_${suffixeExport}.json`,
            "application/json;charset=utf-8;"
        );
    };

    const cartesKpi = [
        {
            label: "Coût par repas",
            valeur: formaterMonnaie(resultat?.obj),
            detail: "Objectif du programme linéaire",
        },
        {
            label: "Coût journalier",
            valeur: formaterMonnaie(resultat?.cout_journalier),
            detail: "3 repas par jour",
        },
        {
            label: "Coût total horizon",
            valeur: formaterMonnaie(resultat?.cout_total),
            detail: "Sur l'ensemble des périodes",
        },
        {
            label: "Résidents servis",
            valeur: resultat ? FORMAT_ENTIER.format(nombreResidents) : "—",
            detail: `${coutsRegime.length} régime(s) actif(s)`,
        },
    ];

    return (
        <div className="m3-root">
            <header className="m3-hero">
                <div>
                    <p className="m3-eyebrow">Module 3 · PL — problème de mélange</p>
                    <h1>Nutrition &amp; Restauration</h1>
                    <p className="m3-subtitle">
                        Optimisation du coût des repas sous contraintes nutritionnelles,
                        de diversité et de stock, pour l'ensemble des régimes du centre.
                    </p>
                </div>
                <div className="m3-hero-aside" aria-label="Informations techniques">
                    <span className="m3-hero-pill">Gurobi · 60 s max</span>
                    <span className="m3-hero-pill m3-hero-pill--soft">API Flask · M3</span>
                </div>
            </header>

            <section className="m3-kpis" aria-label="Indicateurs clés du module 3">
                {cartesKpi.map((carte) => (
                    <article className="m3-kpi" key={carte.label}>
                        <p className="m3-kpi-label">{carte.label}</p>
                        <p className="m3-kpi-value">{carte.valeur}</p>
                        <p className="m3-kpi-detail">{carte.detail}</p>
                    </article>
                ))}
            </section>

            <div className="m3-top-grid">
                <section className="m3-card" aria-labelledby="m3-scenario-title">
                    <div className="m3-card-header">
                        <div>
                            <h2 id="m3-scenario-title">Scénario d'optimisation</h2>
                            <p className="m3-card-subtitle">
                                Les presets sont chargés depuis le backend Flask.
                            </p>
                        </div>
                        {resultat ? <BadgeStatut statut={statut} /> : null}
                    </div>

                    <div className="m3-field">
                        <label htmlFor="m3-scenario">Scénario</label>
                        <select
                            id="m3-scenario"
                            value={nomScenario}
                            onChange={(evenement) => setNomScenario(evenement.target.value)}
                            disabled={scenariosLoading || !scenarios.length}
                        >
                            {scenariosLoading ? (
                                <option value="">Chargement des scénarios…</option>
                            ) : null}
                            {!scenariosLoading && !scenarios.length ? (
                                <option value="">Aucun scénario disponible</option>
                            ) : null}
                            {scenarios.map((scenario) => (
                                <option key={scenario.nom} value={scenario.nom}>
                                    {scenario.label || scenario.nom}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="m3-scenario-resume" aria-live="polite">
                        {scenarioSelectionne ? (
                            <>
                                <span className="m3-chip">
                                    Prix ×
                                    {FORMAT_NOMBRE_2.format(
                                        Number(scenarioSelectionne.facteur_prix ?? 1)
                                    )}
                                </span>
                                <span className="m3-chip">
                                    {String(scenarioSelectionne.rupture ?? "").toLowerCase() ===
                                        "auto3"
                                        ? "Rupture automatique (3 aliments)"
                                        : scenarioSelectionne.rupture
                                            ? `Rupture : ${scenarioSelectionne.rupture}`
                                            : "Aucune rupture"}
                                </span>
                            </>
                        ) : (
                            <span className="m3-muted">Aucun scénario sélectionné.</span>
                        )}
                    </div>

                    <div className="m3-actions">
                        <button
                            type="button"
                            className="m3-btn m3-btn--primary"
                            onClick={lancerOptimisation}
                            disabled={
                                !scenarioSelectionne ||
                                execution ||
                                comparaisonEnCours ||
                                scenariosLoading
                            }
                            aria-busy={execution}
                        >
                            {execution ? (
                                <>
                                    <span className="m3-spinner" aria-hidden="true" />
                                    En cours…
                                </>
                            ) : (
                                "Lancer l'optimisation"
                            )}
                        </button>
                        <button
                            type="button"
                            className="m3-btn m3-btn--secondary"
                            onClick={lancerComparaison}
                            disabled={
                                execution ||
                                comparaisonEnCours ||
                                scenariosLoading ||
                                scenarios.length < 3
                            }
                            aria-busy={comparaisonEnCours}
                        >
                            {comparaisonEnCours ? (
                                <>
                                    <span className="m3-spinner" aria-hidden="true" />
                                    Comparaison {comparaisonProgression}/3…
                                </>
                            ) : (
                                "Comparer les scénarios"
                            )}
                        </button>
                    </div>

                    {scenariosError ? (
                        <div className="m3-alert m3-alert--danger" role="alert">
                            <p>{scenariosError}</p>
                            <button
                                type="button"
                                className="m3-btn m3-btn--ghost m3-btn--small"
                                onClick={() => {
                                    setScenariosLoading(true);
                                    chargerScenarios();
                                }}
                            >
                                Réessayer
                            </button>
                        </div>
                    ) : null}
                </section>

                <aside className="m3-card" aria-labelledby="m3-health-title">
                    <div className="m3-card-header">
                        <div>
                            <h2 id="m3-health-title">Interconnexions</h2>
                            <p className="m3-card-subtitle">
                                État des données partagées avec les autres modules.
                            </p>
                        </div>
                        <button
                            type="button"
                            className="m3-btn m3-btn--ghost m3-btn--small"
                            onClick={() => {
                                setSanteLoading(true);
                                chargerSante();
                            }}
                            disabled={santeLoading}
                        >
                            {santeLoading ? "Vérification…" : "Actualiser"}
                        </button>
                    </div>

                    {santeError ? (
                        <p className="m3-error-text" role="alert">
                            {santeError}
                        </p>
                    ) : null}

                    {santeLoading && !sante ? (
                        <p className="m3-muted">Vérification des fichiers…</p>
                    ) : null}

                    {sante ? (
                        <>
                            <ul className="m3-health-list">
                                <li>
                                    <span
                                        className={`m3-dot ${interconnexions.module_1 ? "m3-dot--on" : "m3-dot--off"
                                            }`}
                                        aria-hidden="true"
                                    />
                                    <span>
                                        <strong>M1</strong> — Population par régime (POP<sub>r</sub>)
                                    </span>
                                    <span className="m3-health-state">
                                        {interconnexions.module_1 ? "Disponible" : "Absent"}
                                    </span>
                                </li>
                                <li>
                                    <span
                                        className={`m3-dot ${interconnexions.module_6 ? "m3-dot--on" : "m3-dot--off"
                                            }`}
                                        aria-hidden="true"
                                    />
                                    <span>
                                        <strong>M6</strong> — Stocks par période
                                    </span>
                                    <span className="m3-health-state">
                                        {interconnexions.module_6 ? "Disponible" : "Absent"}
                                    </span>
                                </li>
                            </ul>

                            <p className="m3-health-title-small">Fichiers d'entrée requis</p>
                            <ul className="m3-health-list m3-health-list--compact">
                                {Object.entries(fichiersRequis).map(([nom, present]) => (
                                    <li key={nom}>
                                        <span
                                            className={`m3-dot ${present ? "m3-dot--on" : "m3-dot--off"
                                                }`}
                                            aria-hidden="true"
                                        />
                                        <span>{nom}</span>
                                        <span className="m3-health-state">
                                            {present ? "OK" : "Manquant"}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </>
                    ) : null}
                </aside>
            </div>

            <section className="m3-card" aria-labelledby="m3-upload-title">
                <div className="m3-card-header">
                    <div>
                        <h2 id="m3-upload-title">Import de données CSV</h2>
                        <p className="m3-card-subtitle">
                            Aperçu local avec Papaparse, puis envoi contrôlé au serveur Flask.
                        </p>
                    </div>
                </div>

                <div className="m3-upload-grid">
                    <div className="m3-upload-controls">
                        <div className="m3-field">
                            <label htmlFor="m3-fichier">Fichier CSV</label>
                            <input
                                id="m3-fichier"
                                ref={inputFichierRef}
                                type="file"
                                accept=".csv,text/csv"
                                onChange={surChangementFichier}
                                aria-describedby="m3-upload-help"
                            />
                            <p className="m3-help" id="m3-upload-help">
                                Noms autorisés par l'API : aliments.csv, regimes.csv,
                                residents_regime.csv.
                            </p>
                        </div>

                        <div className="m3-field">
                            <label htmlFor="m3-type-import">Type de fichier</label>
                            <select
                                id="m3-type-import"
                                value={typeImport}
                                onChange={(evenement) => setTypeImport(evenement.target.value)}
                            >
                                {TYPES_IMPORT.map((type) => (
                                    <option key={type.value} value={type.value}>
                                        {type.label}
                                    </option>
                                ))}
                            </select>
                        </div>

                        {fichierImport ? (
                            <div className="m3-file-meta">
                                <span>
                                    <strong>{fichierImport.name}</strong> ·{" "}
                                    {FORMAT_NOMBRE_2.format(fichierImport.size / 1024)} Ko
                                </span>
                                <button
                                    type="button"
                                    className="m3-btn m3-btn--ghost m3-btn--small"
                                    onClick={retirerFichier}
                                >
                                    Retirer
                                </button>
                            </div>
                        ) : null}

                        <button
                            type="button"
                            className="m3-btn m3-btn--primary"
                            onClick={envoyerFichier}
                            disabled={!fichierImport || importEnCours}
                            aria-busy={importEnCours}
                        >
                            {importEnCours ? (
                                <>
                                    <span className="m3-spinner" aria-hidden="true" />
                                    Envoi…
                                </>
                            ) : (
                                "Envoyer au serveur"
                            )}
                        </button>

                        {importErreur ? (
                            <p className="m3-error-text" role="alert">
                                {importErreur}
                            </p>
                        ) : null}
                        {importMessage ? (
                            <p className="m3-success-text" role="status" aria-live="polite">
                                {importMessage}
                            </p>
                        ) : null}
                    </div>

                    <div className="m3-preview">
                        <h3>Aperçu — 5 premières lignes</h3>
                        {apercuEnCours ? (
                            <p className="m3-muted">Lecture du fichier…</p>
                        ) : null}
                        {apercuErreur ? (
                            <p className="m3-warning-text" role="status">
                                {apercuErreur}
                            </p>
                        ) : null}
                        {apercu.lignes.length ? (
                            <div className="m3-table-wrap">
                                <table className="m3-table m3-table--preview">
                                    <thead>
                                        <tr>
                                            {apercu.champs.map((champ) => (
                                                <th key={champ} scope="col">
                                                    {champ}
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {apercu.lignes.map((ligne, index) => (
                                            <tr key={`apercu-${index}`}>
                                                {apercu.champs.map((champ) => (
                                                    <td key={`${index}-${champ}`}>{ligne[champ] ?? ""}</td>
                                                ))}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        ) : null}
                        {apercu.lignes.length > 0 &&
                            apercu.champsTotal > apercu.champs.length ? (
                            <p className="m3-help">
                                Aperçu limité aux {apercu.champs.length} premières colonnes sur{" "}
                                {apercu.champsTotal} (le fichier complet est envoyé au serveur).
                            </p>
                        ) : null}
                        {!apercu.lignes.length && !apercuEnCours ? (
                            <MessageVide>
                                Sélectionnez un fichier CSV pour afficher les 5 premières
                                lignes.
                            </MessageVide>
                        ) : null}
                    </div>
                </div>
            </section>

            {erreurExecution ? (
                <div className="m3-alert m3-alert--danger" role="alert">
                    <h2>Échec de la résolution</h2>
                    <p>{erreurExecution}</p>
                </div>
            ) : null}

            {resultat ? (
                <>
                    {statut === "infeasible" ? (
                        <section className="m3-banner m3-banner--danger" role="alert">
                            <h2>Modèle infaisable</h2>
                            <p>
                                {messageResultat ||
                                    "Aucune solution ne satisfait simultanément toutes les contraintes."}
                            </p>
                            <p>
                                <strong>Suggestion :</strong> « Les ruptures de stock sont
                                incompatibles avec les besoins nutritionnels ».
                            </p>
                            {iis.length ? (
                                <details className="m3-iis">
                                    <summary>
                                        Contraintes de l'IIS ({FORMAT_ENTIER.format(iis.length)})
                                    </summary>
                                    <ul>
                                        {iis.map((contrainte) => (
                                            <li key={contrainte}>{contrainte}</li>
                                        ))}
                                    </ul>
                                </details>
                            ) : (
                                <p className="m3-muted">
                                    Aucun IIS n'a été renvoyé par le solveur.
                                </p>
                            )}
                        </section>
                    ) : null}

                    {statut === "time_limit" ? (
                        <section className="m3-banner m3-banner--warning" role="status">
                            <h2>Solution non prouvée optimale</h2>
                            <p>
                                La limite de temps a été atteinte. La meilleure solution
                                disponible est affichée ; elle peut encore être améliorée.
                            </p>
                            {messageResultat ? <p>{messageResultat}</p> : null}
                        </section>
                    ) : null}

                    {statut === "error" ? (
                        <section className="m3-banner m3-banner--danger" role="alert">
                            <h2>Erreur du solveur</h2>
                            <p>{messageResultat || "Le backend a signalé une erreur."}</p>
                        </section>
                    ) : null}

                    {warnings.length ? (
                        <section
                            className="m3-alert m3-alert--warning"
                            aria-label="Avertissements du solveur"
                        >
                            <h2>Avertissements ({FORMAT_ENTIER.format(warnings.length)})</h2>
                            <ul>
                                {warnings.map((avertissement, index) => (
                                    <li key={`warning-${index}`}>{avertissement}</li>
                                ))}
                            </ul>
                        </section>
                    ) : null}

                    {aDesResultats ? (
                        <>
                            <section className="m3-card" aria-labelledby="m3-plan-title">
                                <div className="m3-card-header m3-card-header--wrap">
                                    <div>
                                        <h2 id="m3-plan-title">Plan de repas</h2>
                                        <p className="m3-card-subtitle">
                                            {FORMAT_ENTIER.format(plan.length)} ligne(s) ·{" "}
                                            {FORMAT_ENTIER.format(optionsRegimes.length)} régime(s) ·{" "}
                                            {FORMAT_ENTIER.format(nombreResidents)} résident(s)
                                        </p>
                                    </div>
                                    <div className="m3-toolbar">
                                        <div className="m3-inline-field">
                                            <label htmlFor="m3-filtre-regime">Régime</label>
                                            <select
                                                id="m3-filtre-regime"
                                                value={regimeFiltreEffectif}
                                                onChange={(evenement) =>
                                                    setRegimeFiltre(evenement.target.value)
                                                }
                                            >
                                                <option value="all">Tous les régimes</option>
                                                {optionsRegimes.map((idRegime) => (
                                                    <option key={idRegime} value={idRegime}>
                                                        {idRegime} — {nomsRegimes[idRegime] || idRegime}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                        <button
                                            type="button"
                                            className="m3-btn m3-btn--secondary m3-btn--small"
                                            onClick={exporterCSV}
                                            disabled={!plan.length}
                                        >
                                            Exporter CSV
                                        </button>
                                        <button
                                            type="button"
                                            className="m3-btn m3-btn--secondary m3-btn--small"
                                            onClick={exporterJSON}
                                            disabled={!resultat}
                                        >
                                            Exporter JSON
                                        </button>
                                    </div>
                                </div>

                                <div className="m3-table-wrap">
                                    <table className="m3-table">
                                        <caption className="m3-sr-only">
                                            Plan de repas par régime et par aliment, triable et
                                            filtrable.
                                        </caption>
                                        <thead>
                                            <tr>
                                                <EnteteTriable
                                                    colonne="id_regime"
                                                    libelle="Régime"
                                                    tri={tri}
                                                    onChange={changerTri}
                                                />
                                                <EnteteTriable
                                                    colonne="id_aliment"
                                                    libelle="Aliment (ID)"
                                                    tri={tri}
                                                    onChange={changerTri}
                                                />
                                                <EnteteTriable
                                                    colonne="nom"
                                                    libelle="Aliment"
                                                    tri={tri}
                                                    onChange={changerTri}
                                                />
                                                <EnteteTriable
                                                    colonne="quantite_kg_par_repas"
                                                    libelle="kg / repas"
                                                    tri={tri}
                                                    onChange={changerTri}
                                                />
                                                <EnteteTriable
                                                    colonne="cout_par_repas"
                                                    libelle="Coût / repas"
                                                    tri={tri}
                                                    onChange={changerTri}
                                                />
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {lignesPlan.map((ligne) => (
                                                <tr key={`${ligne.id_regime}-${ligne.id_aliment}`}>
                                                    <td>
                                                        <span className="m3-tag">{ligne.id_regime}</span>{" "}
                                                        <span className="m3-muted">
                                                            {nomsRegimes[ligne.id_regime] || ""}
                                                        </span>
                                                    </td>
                                                    <td>{ligne.id_aliment}</td>
                                                    <td>{ligne.nom}</td>
                                                    <td className="m3-num">
                                                        {formaterNombre(ligne.quantite_kg_par_repas)}
                                                    </td>
                                                    <td className="m3-num">
                                                        {formaterMonnaie(ligne.cout_par_repas)}
                                                    </td>
                                                </tr>
                                            ))}
                                            {!lignesPlan.length ? (
                                                <tr>
                                                    <td colSpan={5} className="m3-empty-cell">
                                                        Aucune ligne pour le filtre sélectionné.
                                                    </td>
                                                </tr>
                                            ) : null}
                                        </tbody>
                                    </table>
                                </div>
                            </section>

                            <section className="m3-card" aria-labelledby="m3-charts-title">
                                <div className="m3-card-header">
                                    <div>
                                        <h2 id="m3-charts-title">Visualisations</h2>
                                        <p className="m3-card-subtitle">
                                            Quantités, coûts, conformité nutritionnelle, stocks et
                                            demande transmise à M6.
                                        </p>
                                    </div>
                                </div>

                                <div
                                    className="m3-tabs"
                                    role="tablist"
                                    aria-label="Onglets des graphiques"
                                >
                                    {ONGLETS.map((onglet) => (
                                        <button
                                            key={onglet.id}
                                            type="button"
                                            role="tab"
                                            id={`m3-tab-${onglet.id}`}
                                            aria-selected={ongletActif === onglet.id}
                                            aria-controls={`m3-panel-${onglet.id}`}
                                            className={`m3-tab ${ongletActif === onglet.id ? "m3-tab--active" : ""
                                                }`}
                                            onClick={() => setOngletActif(onglet.id)}
                                        >
                                            {onglet.label}
                                        </button>
                                    ))}
                                </div>

                                <div
                                    className="m3-tabpanel"
                                    role="tabpanel"
                                    id={`m3-panel-${ongletActif}`}
                                    aria-labelledby={`m3-tab-${ongletActif}`}
                                >
                                    {ongletActif === "quantites" ? (
                                        donneesQuantites.length ? (
                                            <GraphiquePlot
                                                donnees={donneesQuantites}
                                                disposition={creerDisposition(
                                                    "Quantité par aliment et par régime (kg / repas)",
                                                    theme,
                                                    {
                                                        barmode: "stack",
                                                        yaxis: { title: { text: "kg par repas" } },
                                                        xaxis: { tickangle: -45 },
                                                        margin: { b: 160 },
                                                    }
                                                )}
                                                hauteur={520}
                                                etiquette="Barres empilées des quantités par aliment et par régime"
                                            />
                                        ) : (
                                            <MessageVide>
                                                Aucune quantité disponible pour ce scénario.
                                            </MessageVide>
                                        )
                                    ) : null}

                                    {ongletActif === "couts" ? (
                                        donneesCouts.length ? (
                                            <GraphiquePlot
                                                donnees={donneesCouts}
                                                disposition={creerDisposition(
                                                    "Coût par repas et par régime",
                                                    theme,
                                                    {
                                                        bargap: 0.35,
                                                        yaxis: { title: { text: "Coût par repas (€)" } },
                                                        xaxis: { tickangle: -25 },
                                                        margin: { b: 90 },
                                                    }
                                                )}
                                                hauteur={430}
                                                etiquette="Barres du coût par repas pour chaque régime"
                                            />
                                        ) : (
                                            <MessageVide>
                                                Aucun coût par régime disponible.
                                            </MessageVide>
                                        )
                                    ) : null}

                                    {ongletActif === "nutrition" ? (
                                        <>
                                            <div className="m3-inline-field m3-chart-select">
                                                <label htmlFor="m3-regime-nutrition">Régime</label>
                                                <select
                                                    id="m3-regime-nutrition"
                                                    value={regimeNutritionAffiche}
                                                    onChange={(evenement) =>
                                                        setRegimeNutrition(evenement.target.value)
                                                    }
                                                    disabled={!regimesNutrition.length}
                                                >
                                                    {regimesNutrition.map((idRegime) => (
                                                        <option key={idRegime} value={idRegime}>
                                                            {idRegime} — {nomsRegimes[idRegime] || idRegime}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                            {nutritionNormalisee ? (
                                                <p className="m3-help">
                                                    100 % = borne minimale : la barre doit rester entre la
                                                    ligne du minimum et celle du maximum (zone verte).
                                                    Survolez chaque point pour les valeurs absolues.
                                                </p>
                                            ) : null}
                                            {donneesNutrition.length ? (
                                                <GraphiquePlot
                                                    donnees={donneesNutrition}
                                                    disposition={creerDisposition(
                                                        `Conformité nutritionnelle — ${nomsRegimes[regimeNutritionAffiche] ||
                                                        regimeNutritionAffiche
                                                        }${nutritionNormalisee
                                                            ? " (apport en % du minimum requis)"
                                                            : " (apport journalier)"
                                                        }`,
                                                        theme,
                                                        {
                                                            barmode: "group",
                                                            yaxis: {
                                                                title: {
                                                                    text: nutritionNormalisee
                                                                        ? "Apport (% de la borne minimale)"
                                                                        : "Apport journalier",
                                                                },
                                                            },
                                                            xaxis: { tickangle: 0 },
                                                            margin: { b: 90 },
                                                        }
                                                    )}
                                                    hauteur={440}
                                                    etiquette="Barres des apports nutritionnels avec les bornes minimales et maximales"
                                                />
                                            ) : (
                                                <MessageVide>
                                                    Aucun apport nutritionnel disponible pour ce régime.
                                                </MessageVide>
                                            )}
                                        </>
                                    ) : null}

                                    {ongletActif === "stock" ? (
                                        donneesStock.length ? (
                                            <GraphiquePlot
                                                donnees={donneesStock}
                                                disposition={creerDisposition(
                                                    "Utilisation du stock par aliment",
                                                    theme,
                                                    {
                                                        barmode: "group",
                                                        yaxis: { title: { text: "kg par période" } },
                                                        xaxis: { tickangle: -45 },
                                                        margin: { b: 170 },
                                                    }
                                                )}
                                                hauteur={500}
                                                etiquette="Barres comparant le stock utilisé et le stock disponible par aliment"
                                            />
                                        ) : (
                                            <MessageVide>
                                                Aucune donnée de stock disponible pour ce scénario.
                                            </MessageVide>
                                        )
                                    ) : null}

                                    {ongletActif === "demande" ? (
                                        <>
                                            <div className="m3-inline-field m3-chart-select">
                                                <label htmlFor="m3-produit-demande">Aliment</label>
                                                <select
                                                    id="m3-produit-demande"
                                                    value={produitDemandeAffiche}
                                                    onChange={(evenement) =>
                                                        setProduitDemande(evenement.target.value)
                                                    }
                                                    disabled={!produitsDemande.length}
                                                >
                                                    {produitsDemande.map((idProduit) => (
                                                        <option key={idProduit} value={idProduit}>
                                                            {idProduit}
                                                        </option>
                                                    ))}
                                                </select>
                                                <span className="m3-help m3-help--inline">
                                                    Demande en kg par période, transmise à M6.
                                                </span>
                                            </div>
                                            {donneesDemande.length ? (
                                                <GraphiquePlot
                                                    donnees={donneesDemande}
                                                    disposition={creerDisposition(
                                                        `Demande alimentaire par période — ${produitDemandeAffiche}`,
                                                        theme,
                                                        {
                                                            yaxis: { title: { text: "kg demandés" } },
                                                            xaxis: {
                                                                title: { text: "Période" },
                                                                tickangle: 0,
                                                            },
                                                            margin: { b: 70 },
                                                        }
                                                    )}
                                                    hauteur={400}
                                                    etiquette="Courbe de la demande alimentaire par période pour le produit sélectionné"
                                                />
                                            ) : (
                                                <MessageVide>
                                                    Aucune demande alimentaire disponible pour ce
                                                    scénario.
                                                </MessageVide>
                                            )}
                                        </>
                                    ) : null}
                                </div>
                            </section>
                        </>
                    ) : (
                        <section className="m3-card">
                            <MessageVide>
                                Aucun plan exploitable pour ce scénario. Consultez le statut,
                                les avertissements et l'IIS ci-dessus.
                            </MessageVide>
                        </section>
                    )}
                </>
            ) : (
                <section className="m3-card m3-empty-card">
                    <h2>Aucune optimisation lancée</h2>
                    <p>
                        Choisissez un scénario puis cliquez sur « Lancer l'optimisation »
                        pour afficher les KPI, le plan de repas et les graphiques.
                    </p>
                    <p className="m3-muted">
                        Le calcul est réalisé exclusivement par le backend Flask et Gurobi ;
                        le navigateur ne fait aucun calcul d'optimisation.
                    </p>
                </section>
            )}

            <section className="m3-card" aria-labelledby="m3-compare-title">
                <div className="m3-card-header m3-card-header--wrap">
                    <div>
                        <h2 id="m3-compare-title">Comparaison des scénarios</h2>
                        <p className="m3-card-subtitle">
                            Base vs S1 (prix +30 %) vs S2 (rupture de 3 aliments clés).
                        </p>
                    </div>
                    <button
                        type="button"
                        className="m3-btn m3-btn--secondary"
                        onClick={lancerComparaison}
                        disabled={execution || comparaisonEnCours || scenarios.length < 3}
                        aria-busy={comparaisonEnCours}
                    >
                        {comparaisonEnCours ? (
                            <>
                                <span className="m3-spinner" aria-hidden="true" />
                                Comparaison {comparaisonProgression}/3…
                            </>
                        ) : (
                            "Comparer les scénarios"
                        )}
                    </button>
                </div>

                {comparaisonErreur ? (
                    <p className="m3-error-text" role="alert">
                        {comparaisonErreur}
                    </p>
                ) : null}

                {comparaisonEnCours && !lignesComparaison.length ? (
                    <p className="m3-muted" role="status">
                        Exécution séquentielle des scénarios Base, S1 et S2…
                    </p>
                ) : null}

                {lignesComparaison.length ? (
                    <>
                        <div className="m3-table-wrap">
                            <table className="m3-table">
                                <caption className="m3-sr-only">
                                    Comparaison du coût journalier, de l'écart avec le scénario
                                    base, du statut et des aliments modifiés.
                                </caption>
                                <thead>
                                    <tr>
                                        <th scope="col">Scénario</th>
                                        <th scope="col">Statut</th>
                                        <th scope="col">Coût journalier</th>
                                        <th scope="col">Écart vs base</th>
                                        <th scope="col">Aliments modifiés</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {lignesComparaison.map((ligne) => (
                                        <tr key={ligne.cle}>
                                            <td>{ligne.label}</td>
                                            <td>
                                                <BadgeStatut statut={ligne.statut} />
                                            </td>
                                            <td className="m3-num">
                                                {formaterMonnaie(ligne.journalier)}
                                            </td>
                                            <td className="m3-num">
                                                {ligne.estBase
                                                    ? "Réf."
                                                    : formaterPourcentage(ligne.ecart)}
                                            </td>
                                            <td title={ligne.message || undefined}>
                                                {ligne.alimentsModifies}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {donneesComparaison.length ? (
                            <GraphiquePlot
                                donnees={donneesComparaison}
                                disposition={creerDisposition(
                                    "Coût journalier par scénario (référence : Base)",
                                    theme,
                                    {
                                        barmode: "group",
                                        bargap: 0.4,
                                        yaxis: { title: { text: "Coût journalier (€)" } },
                                        xaxis: { tickangle: -12 },
                                        margin: { b: 90 },
                                    }
                                )}
                                hauteur={430}
                                etiquette="Barres comparant le coût journalier des scénarios Base, S1 et S2"
                            />
                        ) : (
                            <MessageVide>
                                Aucun scénario ne fournit de coût exploitable.
                            </MessageVide>
                        )}
                    </>
                ) : !comparaisonEnCours && !comparaisonErreur ? (
                    <MessageVide>
                        Cliquez sur « Comparer les scénarios » pour lancer Base, S1 et S2 en
                        séquence.
                    </MessageVide>
                ) : null}
            </section>

            <footer className="m3-footer">
                <span>Module 3 · Nutrition &amp; Restauration</span>
                <span className="m3-muted">
                    Résolution Gurobi côté serveur · interface React
                </span>
            </footer>
        </div>
    );
}
