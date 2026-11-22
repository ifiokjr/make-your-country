/** Adjective forms used for empire titles ("Welsh Empire"). Falls back to "Empire of X". */
const DEMONYMS: Readonly<Record<string, string>> = {
  AFG: "Afghan", AGO: "Angolan", ALB: "Albanian", AND: "Andorran", ARE: "Emirati", ARG: "Argentine", ARM: "Armenian",
  ATG: "Antiguan", AUS: "Australian", AUT: "Austrian", AZE: "Azerbaijani", BDI: "Burundian", BEL: "Belgian",
  BEN: "Beninese", BFA: "Burkinabè", BGD: "Bangladeshi", BGR: "Bulgarian", BHR: "Bahraini", BHS: "Bahamian",
  BIH: "Bosnian", BLR: "Belarusian", BLZ: "Belizean", BOL: "Bolivian", BRA: "Brazilian", BRB: "Barbadian",
  BRN: "Bruneian", BTN: "Bhutanese", BWA: "Botswanan", CAF: "Central African", CAN: "Canadian", CHE: "Swiss",
  CHL: "Chilean", CHN: "Chinese", CIV: "Ivorian", CMR: "Cameroonian", COD: "Congolese", COG: "Congolese",
  COL: "Colombian", COM: "Comorian", CPV: "Cape Verdean", CRI: "Costa Rican", CUB: "Cuban", CYP: "Cypriot",
  CZE: "Czech", DEU: "German", DJI: "Djiboutian", DMA: "Dominican", DNK: "Danish", DOM: "Dominican",
  DZA: "Algerian", ECU: "Ecuadorian", EGY: "Egyptian", ENG: "English", ERI: "Eritrean", ESP: "Spanish",
  EST: "Estonian", ETH: "Ethiopian", FIN: "Finnish", FJI: "Fijian", FRA: "French", FRO: "Faroese",
  FSM: "Micronesian", GAB: "Gabonese", GEO: "Georgian", GHA: "Ghanaian", GIN: "Guinean", GMB: "Gambian",
  GNB: "Bissau-Guinean", GNQ: "Equatoguinean", GRC: "Greek", GRD: "Grenadian", GTM: "Guatemalan", GUY: "Guyanese",
  HND: "Honduran", HRV: "Croatian", HTI: "Haitian", HUN: "Hungarian", IDN: "Indonesian", IND: "Indian",
  IRL: "Irish", IRN: "Persian", IRQ: "Iraqi", ISL: "Icelandic", ISR: "Israeli", ITA: "Italian", JAM: "Jamaican",
  JOR: "Jordanian", JPN: "Japanese", KAZ: "Kazakh", KEN: "Kenyan", KGZ: "Kyrgyz", KHM: "Khmer", KIR: "Kiribati",
  KNA: "Kittitian", KOR: "Korean", KWT: "Kuwaiti", LAO: "Lao", LBN: "Lebanese", LBR: "Liberian", LBY: "Libyan",
  LCA: "Saint Lucian", LIE: "Liechtenstein", LKA: "Sri Lankan", LSO: "Basotho", LTU: "Lithuanian",
  LUX: "Luxembourgish", LVA: "Latvian", MAR: "Moroccan", MCO: "Monégasque", MDA: "Moldovan", MDG: "Malagasy",
  MDV: "Maldivian", MEX: "Mexican", MHL: "Marshallese", MKD: "Macedonian", MLI: "Malian", MLT: "Maltese",
  MMR: "Burmese", MNE: "Montenegrin", MNG: "Mongol", MOZ: "Mozambican", MRT: "Mauritanian", MUS: "Mauritian",
  MWI: "Malawian", MYS: "Malaysian", NAM: "Namibian", NER: "Nigerien", NGA: "Nigerian", NIC: "Nicaraguan",
  NIR: "Northern Irish", NLD: "Dutch", NOR: "Norwegian", NPL: "Nepali", NRU: "Nauruan", NZL: "New Zealand",
  OMN: "Omani", PAK: "Pakistani", PAN: "Panamanian", PER: "Peruvian", PHL: "Filipino", PLW: "Palauan",
  PNG: "Papuan", POL: "Polish", PRK: "North Korean", PRT: "Portuguese", PRY: "Paraguayan", PSE: "Palestinian",
  QAT: "Qatari", ROU: "Romanian", RUS: "Russian", RWA: "Rwandan", SAU: "Saudi", SCT: "Scottish", SDN: "Sudanese",
  SEN: "Senegalese", SGP: "Singaporean", SLB: "Solomon", SLE: "Sierra Leonean", SLV: "Salvadoran",
  SMR: "Sammarinese", SOM: "Somali", SRB: "Serbian", SSD: "South Sudanese", STP: "Santomean", SUR: "Surinamese",
  SVK: "Slovak", SVN: "Slovenian", SWE: "Swedish", SWZ: "Swazi", SYC: "Seychellois", SYR: "Syrian", TCD: "Chadian",
  TGO: "Togolese", THA: "Thai", TJK: "Tajik", TKM: "Turkmen", TLS: "Timorese", TON: "Tongan", TTO: "Trinidadian",
  TUN: "Tunisian", TUR: "Ottoman", TUV: "Tuvaluan", TZA: "Tanzanian", UGA: "Ugandan", UKR: "Ukrainian",
  URY: "Uruguayan", USA: "American", UZB: "Uzbek", VAT: "Papal", VCT: "Vincentian", VEN: "Venezuelan",
  VNM: "Vietnamese", VUT: "Vanuatuan", WLS: "Welsh", WSM: "Samoan", YEM: "Yemeni", ZAF: "South African",
  ZMB: "Zambian", ZWE: "Zimbabwean",
};

/** Names that read better with "the" inside a title ("Kingdom of the Netherlands"). */
const TAKES_ARTICLE = new Set(["USA", "NLD", "BHS", "GMB", "PHL", "MDV", "MHL", "SLB", "COM", "CAF", "DOM", "ARE", "SYC", "FRO"]);

export type EmpireRank = "nation" | "kingdom" | "empire" | "grand-empire";

export function rankFor(territoryCount: number, landShare: number): EmpireRank {
  if (territoryCount >= 14 || landShare >= 0.15) return "grand-empire";
  if (territoryCount >= 5) return "empire";
  if (territoryCount >= 2) return "kingdom";
  return "nation";
}

/** "Wales" → "Kingdom of Wales" → "Welsh Empire" → "Great Welsh Empire". */
export function empireTitle(id: string, name: string, territoryCount: number, landShare: number): string {
  const rank = rankFor(territoryCount, landShare);
  const demonym = DEMONYMS[id];
  const titled = TAKES_ARTICLE.has(id) ? `the ${name}` : name;
  switch (rank) {
    case "nation":
      return name;
    case "kingdom":
      return `Kingdom of ${titled}`;
    case "empire":
      return demonym ? `${demonym} Empire` : `Empire of ${titled}`;
    case "grand-empire":
      return demonym ? `Great ${demonym} Empire` : `Great Empire of ${titled}`;
  }
}

export function demonymOf(id: string): string | undefined {
  return DEMONYMS[id];
}
