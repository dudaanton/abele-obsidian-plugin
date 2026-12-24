export const streamBErrors = {
  'streamBError.keyAddressWaits':
    '{name} atslēga netika nosūtīta: adresi {origin} norādīja aģents vai importēts fails. Atslēga gaida, līdz atļausiet šo adresi.',
  'streamBError.keyAddressRefused':
    '{name} atslēga netika nosūtīta: šajā ierīcē jūs noņēmāt tās atļauju adresei {origin}.',
  'streamBError.speechAddress': 'Ievadiet derīgu runas servera URL.',
  'streamBError.speechModel': 'Ievadiet runas atpazīšanas modeļa nosaukumu.',
  'streamBError.speechTimeout': 'Runas serveris pārāk ilgi neatbildēja.',
  'streamBError.speechNetwork': 'Neizdevās sasniegt runas serveri. Pārbaudiet URL un savienojumu.',
  'streamBError.speechAuth': 'Runas serveris liedza piekļuvi. Pārbaudiet saglabāto atslēgu.',
  'streamBError.speechNotFound': 'Runas serveris neatrada galapunktu vai modeli.',
  'streamBError.speechTooLarge': 'Ieraksts pārsniedz runas servera augšupielādes limitu.',
  'streamBError.speechRateLimit': 'Runas serveris saņem pārāk daudz pieprasījumu. Mēģiniet vēlāk.',
  'streamBError.speechServer': 'Runas serveris ziņoja par kļūdu (HTTP {v0}).',
  'streamBError.speechResponse': 'Runas serveris atbildēja neparedzētā formātā. Pārbaudiet URL.',
  'streamBError.speechEmpty': 'Runas serveris atgrieza tukšu atšifrējumu.',
  'streamBError.deviceIntentUnavailable':
    'Saglabātās atļauju izvēles nav pieejamas. Darbības paliek ierobežotas. Abele mēģinās vēlreiz nākamajā lietošanas reizē.',
  'streamBError.nodeRegistrySave':
    'Neizdevās saglabāt mezgla reģistrāciju. Atbrīvojiet vietu ierīces krātuvē un mēģiniet vēlreiz.',
  'streamBError.diffLineBudget':
    'Šajā salīdzinājumā ir pārāk daudz rindu. Atveriet katru pusi atsevišķi.',
  'streamBError.diffDistinctLines':
    'Pārāk daudz atšķirīgu rindu drošai salīdzināšanai. Atveriet katru pusi atsevišķi.',
  'streamBError.2858c527cf': 'Marķieris netika nosūtīts: {v0}',
  'streamBError.6e74ee0eb3': 'GitHub nepieņēma marķieri, pieprasot {v0}.',
  'streamBError.69e3e92a4b': 'Lai parādītu {v0}, GitHub pieprasa marķieri.',
  'streamBError.d10c3511be':
    'Tas var būt kļūdains, beidzies vai atsaukts. Norādiet jaunu Abele iestatījumos → GitHub.',
  'streamBError.1de332c345': 'Pievienojiet marķieri Abele iestatījumos → GitHub.',
  'streamBError.bc5d838c06': 'Šī marķiera GitHub pieprasījumu limits ir izsmelts.',
  'streamBError.27106edf75': 'GitHub limits pieprasījumiem bez marķiera (60 stundā) ir izsmelts.',
  'streamBError.3d90b66898': 'Tas tiks atiestatīts plkst. {v0}.',
  'streamBError.0af4d24f00': '{v0}Ar marķieri limits ir 5000.',
  'streamBError.9bbd87f900':
    'Šī organizācija izmanto vienoto pierakstīšanos, un marķieris tai nav autorizēts.',
  'streamBError.85596cf701': 'Autorizējiet to šeit: {v0}',
  'streamBError.98f3a2fad0':
    'Autorizējiet to GitHub: Settings → Personal access tokens → marķieris → Configure SSO.',
  'streamBError.525a59abdd':
    '{v0} pieņem pieprasījumus tikai no atļautām IP adresēm, un šīs ierīces adrese nav sarakstā. Pats marķieris ir derīgs.',
  'streamBError.cc22835989':
    'Savienojieties caur organizācijas atļauto biroja tīklu vai VPN vai lūdziet organizācijas īpašniekam pievienot šo adresi. Tas pats marķieris joprojām darbojas datorā, kas ir sarakstā, tāpēc citur tas var darboties, bet šeit ne.',
  'streamBError.8a4e28441e':
    '{v0} noraida precīzo atļauju marķierus, kuru derīguma termiņš pārsniedz atļauto{v1}.',
  'streamBError.deabf54f35':
    'Saīsiniet marķiera derīguma termiņu GitHub — saite ir GitHub ziņojumā zemāk — vai izveidojiet jaunu marķieri ar īsāku termiņu.',
  'streamBError.23ae822430': '{v0} vispār nepieņem personiskos marķierus ar precīzām atļaujām.',
  'streamBError.867dbd63be':
    'To var mainīt tikai organizācijas īpašnieks (organizācijas iestatījumi → Personal access tokens). Līdz tam tās repozitorijus ar šāda veida marķieri nevar nolasīt.',
  'streamBError.cb67a9c5e8': '{v0} nepieņem klasiskos personiskos piekļuves marķierus.',
  'streamBError.4d980c1a74':
    'Izveidojiet marķieri ar precīzām atļaujām, laukā Resource owner izvēloties organizāciju.',
  'streamBError.6c498d7d3c':
    '{v0} ierobežo, kuras lietotnes drīkst lasīt tās datus, un šis ierobežojums attiecas uz šo marķieri.',
  'streamBError.c81e0c8baa':
    'Izmantojiet marķieri ar precīzām atļaujām un organizāciju laukā Resource owner vai lūdziet īpašniekam atļaut piekļuvi.',
  'streamBError.9909829c59': 'GitHub šim marķierim atteica: {v0}.',
  'streamBError.e6f3c80ade':
    'Marķieris ar precīzām atļaujām tiek šādi noraidīts, ja trūkst attiecīgās atļaujas, repozitorijs nav starp tam piešķirtajiem vai tā Resource owner ir jūsu konts, nevis organizācija: tas sasniedz tikai izveides laikā izvēlētā viena īpašnieka repozitorijus. Marķieris, kas vēl gaida organizācijas īpašnieka apstiprinājumu, lasa tikai publiskos datus.',
  'streamBError.e048ee47d3': 'GitHub atteica: {v0}.',
  'streamBError.33dca72ade': 'Repozitorijs ir tukšs: tajā vēl nav failu.',
  'streamBError.67711ed6a1': 'GitHub neko neatrada: {v0}.',
  'streamBError.690d176ada':
    'Tas neeksistē vai marķieris to neredz: privātam repozitorijam bez piekļuves GitHub atbild ar “nav atrasts”, nevis “aizliegts”. Pārbaudiet, ka repozitorijs ir izvēlēts marķierī, tā Resource owner ir organizācija, kam pieder repozitorijs (jūsu kontam izveidots marķieris neredz organizācijas privātos repozitorijus), un, ja organizācija prasa apstiprinājumu, īpašnieks ir apstiprinājis marķieri.',
  'streamBError.8dc365ec07':
    'Ja repozitorijs ir privāts, pievienojiet marķieri Abele iestatījumos → GitHub.',
  'streamBError.6c1e1f640d': 'GitHub atbildēja ar {v0}, pieprasot {v1}.',
  'streamBError.f6a1bafa2b': 'Organizācija',
  'streamBError.679b703e6c': 'Organizācija {v0}',
  'streamBError.d860f8f34f': ' ({v0} d.)',
  'streamBError.65aab2aa1d': 'Nepieciešams: {v0}',
  'streamBError.5247198e11': 'GitHub ziņoja: “{v0}”',
  'streamBError.e3ee915a8e': ' un ',
  'streamBError.e1a3e78cb5': ' vai ',
  'streamBError.22b988efd0': 'Nav konfigurēts pakalpojuma sniedzējs ar modeļiem',
  'streamBError.a07cc0a057': 'Nav konfigurēts aģents',
  'streamBError.f731db85bb': 'Ievadiet komitu, zaru vai tagu.',
  'streamBError.7b457d7047': 'GitHub nenoteica šīs atsauces komita SHA.',
  'streamBError.dfd5e00f0d': 'Avots nenoteica šīs atsauces komita SHA.',
  'streamBError.fe0a3cb7dd': 'Salīdzināšana atcelta',
  'streamBError.9171ce437b': 'GitHub nenoteica mērķa komita SHA.',
  'streamBError.0929738b5b': 'Faila nav abās salīdzinājuma pusēs.',
  'streamBError.46fc41c9da': 'Šāda faila vai atsauces nav.',
  'streamBError.082cf53674': 'GitHub nenosūtīja satura identifikatoru.',
  'streamBError.dfd0b68e6f':
    'GitHub nenosūtīja saturu atbalstītā formātā. API var ierobežot šo failu; atveriet vajadzīgo pusi GitHub.',
  'streamBError.b2ceed2130':
    'Fails pārsniedz salīdzināšanas atmiņas limitu. Atveriet katru pusi atsevišķi.',
  'streamBError.4f737e4ab7': 'Fails nav atrasts salīdzinājuma kokā.',
  'streamBError.4e7bc5e16d': 'Apakšmoduļa komits mainīts. Repozitoriji netiek atvērti automātiski.',
  'streamBError.4d89c4f1ef':
    'Faila lielums nav zināms vai pārsniedz salīdzināšanas atmiņas limitu. Atveriet vajadzīgo pusi atsevišķi.',
  'streamBError.61af9130fa':
    'Liels fails: ielādējiet tekstu ar pogu vai atveriet vajadzīgo pusi atsevišķi.',
  'streamBError.02c437689c':
    'Binārs fails vai neatbalstīts kodējums. Teksta skaits nav pieejams (—).',
  'streamBError.71722fe4dc':
    'Daudz rindu: ielādējiet izmaiņas ar pogu vai atveriet vajadzīgo pusi atsevišķi.',
  'streamBError.cb3497631d': 'Bāzes un mērķa versijās atšķiras rindu beigas (CRLF / LF).',
  'streamBError.f1497cb1f1': 'Tikai Git LFS norādes teksts. Saturs netiek lejupielādēts.',
  'streamBError.ed3d83967c': 'Tikai simboliskās saites teksts. Saite netiek atvērta.',
  'streamBError.a97a5c3772': 'Šī daļa nav saglabāta darbam bezsaistē. {v0}',
  'streamBError.0e5771af81': 'Izvēlieties konkrētu repozitorija atrašanās vietu.',
  'streamBError.74656128ba':
    'Neizdevās uzskaitīt visus izmaiņu pieprasījuma komitus. Atveriet pakalpojumu, lai lasītu pārējos.',
  'streamBError.d4470c2927': 'Diskusija nav atrasta.',
  'streamBError.bcb47435bb':
    'GitHub neatgrieza visu repozitorija sarakstu — tas ir pārāk liels lejupielādei meklēšanai.',
  'streamBError.52ab21f79c':
    'Repozitorija izmērs šajā komitā ir {v0}, kas pārsniedz Abele iestatījumos → GitHub noteikto {v1}.',
  'streamBError.908ff82a4d': 'GitHub koda meklēšana atiestatīta',
  'streamBError.d353a99eb4': 'Atcelts',
  'streamBError.6151f41d37':
    'GitHub koda meklēšanai vajadzīgs marķieris. Pievienojiet to Abele iestatījumos → GitHub.',
  'streamBError.fc0bde16c0': 'GitHub nenorādīja koku: {v0}.',
  'streamBError.cae3891ed5':
    'GitHub nenosūtīja pilnu koku: {v0}. Mēģiniet vēlreiz, kad tas būs pieejams.',
  'streamBError.6ab83b4090': 'GitHub nenosūtīja repozitorija koku.',
  'streamBError.61746dfc8f': 'GitHub nenosūtīja pilnu augšējā līmeņa koku.',
  'streamBError.9ae33c33a2':
    'Pašreizējie faili salīdzināšanas laikā mainījās. Atkārtojiet salīdzināšanu.',
  'streamBError.a890b77334':
    'Šis mezgla repozitorijs vairs nav pieejams. Pievienojieties vēlreiz vai izvēlieties darbvietu.',
  'streamBError.1d3298ac1d':
    'Lasīšanas laikā mainījās repozitorija piekļuves atļauja. Atsvaidziniet, ja vēlaties turpināt.',
  'streamBError.b46591df0d':
    'Darba koka dati ir novecojuši. Atsvaidziniet, lai apskatītu pašreizējos failus.',
  'streamBError.1a2309dd33':
    'Šī repozitorija versija ir novecojusi. Atsvaidziniet to, ja vēlaties turpināt.',
  'streamBError.b930e16c73':
    'Šis repozitorija saraksts pārsniedz skata limitu. Sašauriniet ceļu vai meklēšanu.',
  'streamBError.df8a5b2002': 'Mezgls nevarēja atgriezt pilnu sarakstu.',
  'streamBError.7de42eef4a': 'Noklusējuma zars nav zināms. Izvēlieties zaru salīdzināšanai.',
  'streamBError.696ab2ea7b': 'Šī darbvieta nav atrasta vai nav pieejama. Izvēlieties citu.',
  'streamBError.888e010715': 'Saglabātais fails ir pārāk liels automātiskai attēlošanai.',
  'streamBError.6018e8db9e': 'Binārs fails · nav teksta priekšskatījuma.',
  'streamBError.96018da9a1': 'Fails ir pārāk liels automātiskai attēlošanai.',
  'streamBError.88e5c20cd0':
    'Šis saknes komits pārsniedz mainīto failu skata limitu. Tā vietā pārlūkojiet tā koku.',
  'streamBError.b0f4afdb21': 'Fails pārsniedz salīdzinājuma rindu limitu.',
  'streamBError.d2999e7b21': 'Šim failam nav pieejamu teksta izmaiņu.',
  'streamBError.b2d5677c39': 'Faili skatīšanas laikā var mainīties. Atsvaidziniet datus.',
  'streamBError.f3d48d14b9': 'Izmaiņas kopš kopīgā priekšteča.',
  'streamBError.9da9b97d87': 'Binārs vai liels fails · atveriet katru pusi atsevišķi.',
  'streamBError.cace6bbbbf':
    'marķieris ir iestatīts vietnei {v0} (iestatījums Serveris), bet šis atrodas vietnē {v1}.',
  'streamBError.ad2081e8e0':
    'marķieris ir iestatīts, taču šīs ierīces atslēgu saišķī tā nav. Ielīmējiet marķieri vēlreiz Abele iestatījumos → GitHub vai, ja atslēgas tiek sinhronizētas, atbloķējiet tās Abele iestatījumos → Pārsūtīšana → Sinhronizētās atslēgas.',
  'streamBError.bb2a67e714':
    '“{v0}” nav repozitorijs. Norādiet īpašnieks/nosaukums vai jebkuru saiti uz repozitoriju.',
  'streamBError.9cfa0264aa':
    '{v0} nav ne github.com, ne iepriekš norādītais serveris, tādēļ šeit tas netiek lasīts.',
  'streamBError.a51346d01d': 'Pieprasīts arī caur GraphQL, un arī tur atteikts: “{v0}”',
  'streamBError.2eac8a11cd': 'Pieprasīts arī caur GraphQL: {v0}',
  'streamBError.6b52eb9983':
    'Tas pats marķieris nolasīja pašu vienumu. Tātad marķierim netrūkst atļaujas: serveris noraida šo konkrēto pieprasījumu. Pārējais tiek rādīts; šo daļu atveriet GitHub.',
  'streamBError.2528c26585':
    'Tas pats marķieris nolasīja pašu vienumu, kam vajadzīga {v0} (lasīšana) — viena no šim pieprasījumam derīgajām atļaujām. Tātad marķierim netrūkst atļaujas: serveris noraida šo konkrēto pieprasījumu. Pārējais tiek rādīts; šo daļu atveriet GitHub.',
  'streamBError.1209bb12ff': 'Šajā versijā šim pakalpojumam nav pieejams.',
  'streamBError.d4d581aba2': 'Pakalpojums neatgrieza nemaināmu komitu.',
  'streamBError.f1fe763173': 'Šis ceļš ir fails.',
  'streamBError.b305654ab9': 'Šis ceļš ir mape.',
  'streamBError.2f27e1a646': 'Pakalpojums neatgrieza pilnu saknes koku.',
  'streamBError.dae9ef12db': 'Pakalpojums neatgrieza mapes koka identifikatoru.',
  'streamBError.f308135e99': 'Pakalpojums neatgrieza pilnu mapes koku.',
  'streamBError.cd278c1617': 'Šis mērķis pieder citam repozitorijam vai serverim.',
  'streamBError.43d93bea97': 'Šī atsauce pakalpojumā nav atrasta.',
  'streamBError.0495ef01d3': 'Nederīgs Forgejo serveris.',
  'streamBError.b51a173612': 'Nederīgs Forgejo API ceļš.',
  'streamBError.0f69117eda': 'API URL nedrīkst saturēt piekļuves datus.',
  'streamBError.de772eddd4': 'Neizdevās sasniegt Forgejo pakalpojumu.',
  'streamBError.9759c8d4b7':
    'Forgejo pāradresēja pieprasījumu; pārbaudiet iestatīto servera adresi.',
  'streamBError.8988c7148a': 'Forgejo atgrieza nelasāmu atbildi.',
  'streamBError.5f32006dc8': 'Nederīgs Forgejo lapu limits.',
  'streamBError.31f4a37ff9': 'Nederīga Forgejo lapas atbilde.',
  'streamBError.1ea731dddc': 'Nederīga Git pakalpojuma bāzes adrese.',
  'streamBError.5e61d71bfc': 'Nederīgs Git pakalpojuma ceļš.',
  'streamBError.8e9468f2f5': 'Repozitorijs pieder citam serverim.',
  'streamBError.ee5b3b4622': 'Nederīgs GitHub repozitorija ceļš.',
  'streamBError.3aef34f6c5': 'Šai pakalpojuma sniedzēja versijai nav pārbaudīta shēmas apraksta.',
  'streamBError.48c142c51b': 'Forgejo savienojums ir noņemts vai mainīts.',
  'streamBError.7351aeb8ca': 'Forgejo savienojums ir noņemts vai mainīts; pārlādējiet šo cilni.',
  'streamBError.233dcaa94f':
    'Savienojuma marķieris šajā ierīcē nav pieejams; atbloķējiet sinhronizētās atslēgas vai pievienojiet marķieri.',
  'streamBError.b83e5c8317': 'Nederīga Forgejo ceļa daļa.',
  'streamBError.8016408637': 'Nederīgs Forgejo repozitorijs.',
  'streamBError.43ad51d8f0': 'Forgejo atteica pieprasījumu ({v0}).',
  'streamBError.399ef88060': 'Šajā pakalpojumā pieejami vēl rezultāti.',
  'streamBError.01fa8fb2a8': 'Šis ieraksts ir saite, nevis parasts fails.',
  'streamBError.af130c9cfc': 'Fails ir pārāk liels attēlošanai.',
  'streamBError.fe05b9bbe4': 'Pakalpojums neatgrieza faila saturu.',
  'streamBError.9ff28c9fad': 'Binārs fails.',
  'streamBError.329a3b9f4a': 'Binārs fails vai kodējums nav UTF-8.',
  'streamBError.1e226ce2d8': 'Neizdevās pārbaudīt kontu.',
  'streamBError.90fa9dca4e': 'Piekļuves pārbaude neizdevās.',
  'streamBError.ec18ec18e8':
    'Izmantojiet marķieri ar lasīšanas piekļuvi šai darbībai un repozitorijam.',
  'streamBError.596c52f1eb': 'Neizdevās izveidot savienojumu',
  'streamBError.78b93810bf': 'Neizdevās nolasīt mapi',
  'streamBError.6097572d7b': 'Neizdevās ielādēt mezglu',
  'streamBError.2bf254e296': 'Neizdevās nolasīt failu',
  'streamBError.c4dfa2b119': 'Neizdevās ielādēt vēsturi',
  'streamBError.a11a2d3c13': 'Neizdevās ielādēt komitu',
  'streamBError.dd4481bfbe': 'Nederīga regulārā izteiksme: {v0}',
  'streamBError.921180cd63': 'Pakalpojums atgriež faila kopsavilkumu bez pašām izmaiņām.',
  'streamBError.3dd6c9269c': 'Pakalpojums nenodrošināja šī faila teksta izmaiņas.',
  'streamBError.edafd9ed12':
    'GitHub nenodrošināja izmaiņas šim marķierim. Failu saraksts saņemts caur GraphQL API, kas nesatur izmaiņas; atveriet izmaiņu pieprasījumu GitHub, lai tās lasītu.',
  'streamBError.591f69a90b':
    'GitHub nenodrošināja salīdzinājumu šim marķierim. Komiti saņemti caur GraphQL API, kas nesatur mainītos failus; atveriet salīdzinājumu GitHub, lai tos lasītu.',
  'streamBError.c169cf0a0c':
    'GitHub API salīdzina tikai no zaru atdalīšanās punkta, tādēļ šeit redzamas head izmaiņas kopš tā brīža, nevis abas versijas blakus, kā to prasa divi punkti saitē. Lai to skatītu, atveriet GitHub.',
  'streamBError.fa96a837ce': 'Jaunā sarunas cilne aizvērta.',
  'streamBError.93215f7df9': 'Sarunas kopēšana atcelta.',
  'streamBError.2f113794db':
    'Deleģētā darba sarakste nav pieejama. Atveriet avota sarunu vēlreiz un mēģiniet atkārtoti.',
  'streamBError.8f777786c2': 'Neizdevās saglabāt deleģētā darba saraksti.',
  'streamBError.f327a9464f': 'Neizdevās saglabāt jauno sarunu.',
  'streamBError.2e42fe1f95': 'Kontekstuālajam skatam vajadzīgs apstiprināts nolūks.',
  'streamBError.d132590f46': 'Neizdevās saglabāt, ka tas ir redzēts. Mēģiniet vēlreiz.',
  'streamBError.e4184853d0': 'ZIP izsaukuma īpašnieks mainījās',
  'streamBError.960fe81dfd': 'ZIP rakstīšanas darbībām vajadzīgs apstiprinājums',
  'streamBError.cf2e4ddaac': 'Zara robeža mainījās pirms turpinājuma',
  'streamBError.55409a75b4': 'Neizdevās saglabāt atļauju. Darbība netika sākta.',
  'streamBError.854a5410e5': 'Šajā sarunā vēl top atbilde. Pagaidiet, līdz tā ir pabeigta.',
  'streamBError.3865c0186d': 'Atbilde vairs nav pieejama.',
  'streamBError.c85c1160fb': 'Saruna mainīta citur. Atveriet to vēlreiz pirms izmaiņu veikšanas.',
  'streamBError.c5908dd3f8': 'Šī atbilde tiek mainīta. Mēģiniet vēlreiz, kad tas būs pabeigts.',
  'streamBError.8d825ed127': 'Izcelt var tikai saglabātas modeļa atbildes.',
  'streamBError.e6d5371478': 'Iezīmētā teksta versija mainījās. Iezīmējiet fragmentu vēlreiz.',
  'streamBError.9ed6e7f6a7': 'Enkura identitātei sarunā jābūt unikālai.',
  'streamBError.392bcbe1e7': 'Saglabātā saruna ir mainījusies.',
  'streamBError.a2091f71aa': 'Šis ziņojums tiek mainīts. Mēģiniet vēlreiz, kad tas būs pabeigts.',
  'streamBError.0d2f0c2bed': 'Iezīmējuma enkurus var veidot tikai saglabātiem sarunas ziņojumiem.',
  'streamBError.36e8bead5c':
    'Iezīmējuma enkurus var veidot tikai saglabātiem lietotāja vai modeļa ziņojumiem.',
  'streamBError.eda0e6622d':
    'Saglabātā saruna ir mainījusies. Pirms sasaistīšanas atveriet to vēlreiz.',
  'streamBError.c93dfca065': 'Saglabājiet vecāksarunu pirms deleģēšanas mezglam apstiprināšanas',
  'streamBError.132388cd4d': 'Vecāksaruna mainījās',
  'streamBError.7d35f0db1e':
    'Nav zināms, vai saite tika saglabāta. Atveriet sarunu vēlreiz un pirms rakstīšanas pārbaudiet saglabāto avotu.',
  'streamBError.e0774494e5': 'Vispirms iezīmējiet vārdus modeļa atbildē.',
  'streamBError.5d1f47524d': 'Izvēlieties izcēluma krāsu.',
  'streamBError.218b14f26c': 'Izcēlums vairs nav pieejams.',
  'streamBError.9b77d73c1b': 'Pagaidiet, līdz šajā sarunā ir pabeigta atbilde.',
  'streamBError.9390b6928f':
    'Priekšlikums ir pieņemts. Pabeidziet tā lietošanu, pēc tam vecākatbildē izmantojiet Atsaukt.',
  'streamBError.879f176aec': 'Priekšlikums vairs negaida lēmumu.',
  'streamBError.dee0fd6565':
    'Sarunā vēl ir nesaglabātas izmaiņas. Pirms aizvēršanas mēģiniet saglabāt vēlreiz.',
  'streamBError.80d27f4757': 'Paplašinājumu nevar apstiprināt, kamēr saruna mainās.',
  'streamBError.97188092c4': 'Saglabātā diskusija nav pieejama vai tās identitāte ir mainījusies.',
  'streamBError.ab47750c92': 'Diskusija mainījās, apstiprinot paplašinājumu.',
  'streamBError.cfe8f23fc1':
    'Lokālais darbs mainījās. Apstipriniet saglabāto sarunu pirms paplašināšanas atkārtošanas.',
  'streamBError.92f4905c24': 'Iezīmējuma avots vairs nav atvērts.',
  'streamBError.0bda7be5eb': 'Saruna mainījās atgriešanās laikā. Atveriet saiti vēlreiz.',
  'streamBError.4d4b0467c4':
    'Saruna mainīta citur. Pabeidziet vai saglabājiet lokālo darbu pirms atgriešanās pie iezīmējuma.',
  'streamBError.963ca9ee5b': 'Neizdevās ielādēt jauno diskusiju.',
  'streamBError.73cf5550f9': 'Neizdevās noteikt šī faila diskusijas identitāti.',
  'streamBError.1fa876b018': 'Komentārs atvērts. Atkārtojiet pārdēvēšanu.',
  'streamBError.774edb1289': 'Vecāksaruna nav pieejama.',
  'streamBError.d7e135b1f7': 'Vecākatbilde nav pieejama.',
  'streamBError.7190d9a20e': 'Iezīmētais fragments nav pieejams. Sāciet jaunu komentāru.',
  'streamBError.e5ad2cbf8c': 'Vecāksaruna atvērta. Pārskatiet priekšlikumu vēlreiz.',
  'streamBError.8d7c0dc93d':
    'Šis atsaukšanas plāns vairs nepieder šai sarunai; atveriet to vēlreiz',
  'streamBError.81d9f5765b': 'Autentificētais savienojums ar mezglu netika pabeigts.',
  'streamBError.ce4159a6ef':
    'Šim failam nav teksta izmaiņu (binārs, tukšs, pārdēvēts vai saīsināts fails).',
  'streamBError.cdc8d9cfa0':
    'GitHub savienojums mainījās; mēģiniet vēlreiz ar pašreizējiem piekļuves datiem.',
  'streamBError.2ea0bf550b': 'GitHub pieprasījumi ir pauzēti līdz {v0}. Mēģiniet vēlreiz pēc tam.',
  'streamBError.0eb5b3ed5a': 'GitHub pieprasījuma galamērķis nav atļauts.',
  'streamBError.1c867e3040': 'Neizdevās sasniegt {v0}.',
  'streamBError.6a1efa8857': 'GitHub pāradresēja pieprasījumu; tas netika atkārtots.',
  'streamBError.c2ad5cd823': 'GitHub atgrieza nederīgu pāradresāciju.',
  'streamBError.6523b94909': 'GitHub pāradresēja uz nedrošu galamērķi.',
  'streamBError.dae8766b06': 'GitHub nosūtīja {v0} bez satura.',
  'streamBError.a0ebbf6573': 'Nederīgs attēla URL.',
  'streamBError.04b71aa0cc': 'GitHub nosūtīja {v0} attēla vietā.',
  'streamBError.147dd984fc':
    'Lai caur GraphQL nolasītu {v0}, jāpiesakās GitHub. Pievienojiet marķieri Abele iestatījumos → GitHub.{v1}',
  'streamBError.c7437fbf46': 'GitHub atgrieza tukšu atbildi.',
  'streamBError.c2583399b1': 'GitHub savienojums ir dzēsts vai nav zināms.',
  'streamBError.8e264bfe49': 'Šis pakalpojuma sniedzējs GitHub adapterī nav pieejams.',
  'streamBError.74e2c88c85': 'Neizdevās nolasīt attēlu',
  'streamBError.fbba4c81db': 'Šajā ierīcē attēlu dekodēšana nav pieejama',
  'streamBError.35732e49c9': 'Attēlā nav atrasts mezgla uzaicinājums',
  'streamBError.f5b8b2ba78': 'Neizdevās nolasīt sarunu no šī pakalpojuma.',
  'streamBError.9acce75256': 'Neizdevās nolasīt izmaiņu pieprasījuma recenzijas no šī pakalpojuma.',
  'streamBError.545311af41': 'Nezināma straumēšanas kļūda',
  'streamBError.0f56130f3d': 'Radās nezināma kļūda',
  'streamBError.338214ff83': 'Aģentam “{v0}” nav iestatīta izmantojama modeļa',
  'streamBError.cbbb077a00': 'Šis mērķis vairs nav pieejams. Atsvaidziniet tā mapi.',
  'streamBError.d15771e911': 'Git darbībām nepieciešams atjaunināts mezgls.',
  'streamBError.54a4d809c8': 'Vispirms atsvaidziniet mapi.',
  'streamBError.607e975b14': 'Vēl tiek izpildīta cita Git darbība.',
  'streamBError.97797a06f1': 'Šeit nav komita, no kura sākt zaru.',
  'streamBError.890a0701f9': 'Izmaiņu pieprasījumiem nepieciešams atjaunināts mezgls.',
  'streamBError.8a0e599716': 'Šis mērķis pieder citai mezgla reģistrācijai.',
  'streamBError.e1b43e1573':
    'Šī mērķa faili nav saglabāti ierīcē. Atjaunojiet savienojumu, lai tos ielādētu.',
  'streamBError.b4836687ce':
    'Atjaunojiet savienojumu, lai ielādētu mapes ierakstus, kas nav saglabāti ierīcē.',
  'streamBError.29f751894a': 'Atsvaidziniet mapi, pirms turpināt tās novecojušo sarakstu.',
  'streamBError.fd3e95b2aa': 'Mezgls neatgrieza nākamo lapu',
  'streamBError.d6473017d0':
    'Fails nav saglabāts šajā ierīcē. Atjaunojiet savienojumu, lai to atvērtu.',
  'streamBError.cf3ad06448':
    'Bezsaistē · saglabātā versija. Atjaunojiet savienojumu, lai iegūtu pašreizējo saturu.',
  'streamBError.4566a5a6f4': 'Faila atbilde pieder citam mērķim.',
  'streamBError.91f21e6d95': 'Mezgls nenorāda šī zara attālo repozitoriju nosūtīšanai.',
  'streamBError.474dc449ab': 'Izmaiņu pieprasījumam nepieciešams zars, nevis atvienots komits.',
  'streamBError.9ca0d465a5': 'Izmaiņu laikiem un zaru atšķirībām nepieciešams atjaunināts mezgls.',
  'streamBError.d4a2fc884b': 'Zara stāvoklim nepieciešams atjaunināts mezgls.',
  'streamBError.6714d255c9':
    'Mape pārsniedz koka 10 000 ierakstu ierobežojumu. Izmantojiet repozitorija pārlūku ar lapošanu.',
  'streamBError.b98a7f8f5f': 'Attēla priekšskatījuma ierobežojums ir 4 MiB.',
  'streamBError.9bc23eb575': 'Darba failu salīdzināšanai vispirms jānolasa pašreizējais stāvoklis.',
  'streamBError.aecd43ae62':
    'Darba koka salīdzināšanai zarā bez komitiem nepieciešams atjaunināts mezgls.',
  'streamBError.8647963b04': 'Šim failam nav pieejams teksta salīdzinājums.',
  'streamBError.23d06ee9cc': 'Šim failam nav iespējams ierobežots teksta priekšskatījums.',
  'streamBError.6e57d7786b':
    'Atrisiniet konfliktu koda redaktorā vai repozitorija pārlūkā; vienā salīdzinājumā kāda no pusēm netiktu parādīta.',
  'streamBError.a3b91e1549':
    'Indeksā esoša attēla priekšskatījumam jānolasa Git indeksa objekts, bet šis savienojums to neatbalsta.',
  'streamBError.d822bad866': 'Parastai mapei nav Git vēstures.',
  'streamBError.aa6abd6309': 'Šajās izmaiņās nav teksta bloku pieļaujamajās robežās.',
  'streamBError.0e5dd7f8f9':
    'Saglabātās izmaiņas neatbilst šim failam. Atsvaidziniet, lai iegūtu jaunu salīdzinājumu.',
  'streamBError.ac7deb53ca': 'Mezgla saturs ir nederīgs vai pārāk liels',
  'streamBError.3e93167395': 'Nepilnīgs mezgla saturs',
  'streamBError.61353475a2': 'Failu nevar rediģēt ierobežotajā teksta redaktorā',
  'streamBError.99ca5e24c2':
    'Redaktors pieņem esošus UTF-8 failus līdz 32768 rakstzīmēm ārpus Git metadatiem',
  'streamBError.83795aa299':
    'Lokālais melnraksts pārsniedz saglabājamā satura limitu; pirms aizvēršanas nokopējiet to',
  'streamBError.164ef4c4d9':
    'Saglabāšanas rezultāts nav noskaidrots; pārbaudiet to pirms rediģēšanas',
  'streamBError.bcc3e13a88':
    'Pirms saglabāšanas atjaunojiet savienojumu; jūsu lokālais melnraksts ir saglabāts.',
  'streamBError.26e0c3b094':
    'Pirms atkārtotas saglabāšanas apskatiet pašreizējo versiju un izvēlieties to par pamatu',
  'streamBError.a5f9367699':
    'Melnraksts pārsniedz UTF-8 saglabāšanas limitu — 32768 rakstzīmes — vai satur neatbalstītu tekstu. Jūsu lokālais melnraksts ir saglabāts.',
  'streamBError.6077692b27': 'Nederīga faila saglabāšanas apliecinājuma identitāte',
  'streamBError.67ccffde77':
    'Saglabāšanas rezultāts nav noskaidrots; tās priekšnosacījumu nevar mainīt',
  'streamBError.3d90fa2b83':
    'Saglabāšanas rezultāts nav noskaidrots; nedzēsiet melnrakstu un pierādījumus',
  'streamBError.dfd2326f20': 'Failu nevar rediģēt',
  'streamBError.04e25ee78d': 'Saglabāšanas rezultāts nav noskaidrots',
  'streamBError.94302699b3':
    'Neizdevās saglabāt lokālo melnrakstu. Neaizveriet šo logu un pirms aizvēršanas nokopējiet tekstu.',
  'streamBError.e61aa4bddc': 'Faila skats mainījās, pirms sākās saglabāšana',
  'streamBError.3d0331c807': 'Faila skats mainījās pirms melnraksta saskaņošanas',
  'streamBError.896b98b01e': 'Nav lokāla melnraksta, ko paturēt',
  'streamBError.17dd70d322': 'invalid_anchor: vienam komentāram atlasiet ne vairāk kā 200 rindas',
  'streamBError.ad8aa99210': 'Gaida iesniegto recenziju',
  'streamBError.2d8481c0c6':
    'Recenzija pārsniedz mezgla ierobežojumus: ne vairāk kā 32 komentāri, 200 rindas un 2000 rakstzīmes katrā komentārā',
  'streamBError.7a17a125e6': 'Ievadiet komentāru',
  'streamBError.3bf18401ad': 'Pirms recenzijas nosūtīšanas atveriet darbvietas sesiju',
  'streamBError.535c73617c':
    'Saruna, kurai sūtāt, nav gatava. Nekas nav nosūtīts. Pirms nosūtīšanas atveriet recenziju vēlreiz.',
  'streamBError.d7e2b0292d':
    'Saglabātā mapes darbība ir mainījusies. Pārbaudiet to pirms atkārtošanas.',
  'streamBError.a0a1c7d80c':
    'Dzēšanas rezultāts nav zināms. Atjaunojiet savienojumu un pārbaudiet sākotnējo dzēšanu.',
  'streamBError.fcff0cdbbc':
    'Sākotnējā dzēšana tika atteikta: {v0}. Tās apliecinājums ir saglabāts.',
  'streamBError.96b7c749ee': 'Šajā klientā nevar noņemt pārvaldītu darba koku.',
  'streamBError.35eb88371d':
    'Dzēšanas rezultāts nav zināms. Neaiztieciet mērķi un pirms atkārtošanas pārbaudiet to pašu darbību.',
  'streamBError.8d6b5aefb7':
    'Darba koks ir mainījies. Pirms dzēšanas atsvaidziniet un pārbaudiet to.',
  'streamBError.29f8c77828':
    'Trūkst šī mezgla reģistrācijas. Atjaunojiet savienojumu mezgla panelī.',
  'streamBError.eed78d87c1':
    'Aizsargātajam lokālajam kanālam jāizmanto tieši atgriezeniskās cilpas (loopback) adrese.',
  'streamBError.5f035cba63': 'Nederīgs lokālā mezgla ports',
  'streamBError.8f82f94ebf': 'Attēla saturs nav pieejams priekšskatījumam.',
  'streamBError.576e97984e':
    'Mezgls vairs nezina šīs Git darbības stāvokli. Pirms atkārtošanas atsvaidziniet un apskatiet, kas notika.',
  'streamBError.23563064bf': 'Pirms izmaiņu atmešanas atsvaidziniet mapi.',
  'streamBError.1248b93aec': 'Vēl nav ko nosūtīt: zarā nav komitu.',
  'streamBError.b2c46ecdf3': 'Atjauniniet mezglu, lai iegūtu datus no attālā repozitorija.',
  'streamBError.5e20368923': 'Atjauniniet mezglu, lai šeit izveidotu zaru.',
  'streamBError.b43838f570': 'Kreisās sānjoslas cilne nav pieejama.',
  'streamBError.4ec802bae5': 'Pirms repozitorija atvēršanas atjaunojiet savienojumu ar mezglu.',
  'streamBError.0702fbb835': 'Tika gaidīts mezgla repozitorijs',
  'streamBError.69096135bb':
    'Mezgls ir bezsaistē; pirms aģenta repozitorija lasīšanas atjaunojiet savienojumu.',
  'streamBError.0e3c3b3571': 'Repozitorija navigācija neatbilst apstiprinātajam avotam.',
  'streamBError.4d299e3ab0':
    'Lokālais melnraksts mainīts citā skatā. Pirms koplietotā melnraksta pārlādes nokopējiet redzamo tekstu.',
  'streamBError.3cdea71657': 'Binārs fails: teksta priekšskatījums nav pieejams.',
  'streamBError.9ba095fdb1': 'Lai rādītu šo failu, repozitorija pārlūkā jāizvēlas lielāka ielāde.',
  'streamBError.e12006025a': 'Mezgls atgrieza nepilnīgu sarakstu',
  'streamBError.7d3850fd71': 'Nepilnīga vēsture',
  'streamBError.f87df21e8e':
    'Saruna ir pārvietota. Nekas nav nosūtīts. Pirms atkārtotas nosūtīšanas pārbaudiet pašreizējo mērķi.',
  'streamBError.573c6d85e4': 'Saruna tika atvērta. Veidojiet kopsavilkumu tās sesijā.',
  'streamBError.79654b25ba': 'Deleģētu izpildi nevar saglabāt vai ielādēt kā sarunu.',
  'streamBError.705ef1d387': 'Diskusijas krātuve meklēšanas laikā mainījās.',
  'streamBError.3fe6722d6b': 'Šī saruna jāatver vēlreiz. Izdariet to pirms saglabāšanas.',
  'streamBError.653067e964': 'Diskusija tika dzēsta sagatavošanas laikā.',
  'streamBError.f43a0fbfa4': 'Diskusijas versija mainījās.',
  'streamBError.3fcb34cb40': 'Diskusijas versija ir pārvietota.',
  'streamBError.8bbaf67475':
    'Diskusija turpina mainīties. Atveriet to vēlreiz, kad sinhronizācija būs pabeigta.',
  'streamBError.33d4df464a':
    'Diskusijas identitāte mainīta citur. Saskaņojiet izmaiņas pirms saglabāšanas.',
  'streamBError.0550ea75bd': 'Diskusija mainīta citur. Saskaņojiet izmaiņas pirms saglabāšanas.',
  'streamBError.bd60b807a8': 'Kā sarunas žurnālu var saglabāt tikai sarunu.',
  'streamBError.1117c0caf4':
    'Šī saruna jāatver vēlreiz, pirms var saglabāt, vai tai jāpievērš uzmanība.',
  'streamBError.8f516a3c74':
    'Diskusijas identitāte mainījās saglabāšanas laikā. Saskaņojiet izmaiņas pirms atkārtotas saglabāšanas.',
  'streamBError.1af2ceac85': 'Saruna nav pieejama.',
  'streamBError.9c6ece335c': 'Izpilde mainīta citur. Pirms izmaiņu veikšanas atveriet to vēlreiz.',
  'streamBError.d0994129e6':
    'Atlases versija mainījās. Pirms atkārtotas atlases atveriet sarunu vēlreiz.',
  'streamBError.746178d21f': 'Versijas un attēlojuma identitāte nedrīkst būt tukša',
  'streamBError.ed46dd4b52': 'Atlases attēlojums ir mainījies. Izmantojiet saderīgu atveidotāju.',
  'streamBError.c65ee43131': 'Enkura identitātei jābūt unikālai',
  'streamBError.65a4ef0134': 'Nevar droši noteikt anotācijas vietu šajā avota versijā.',
  'streamBError.c40ccc6302': 'Pārdēvētās kartītes ceļu nevar droši attēlot vikisaitē.',
  'streamBError.e894e2a984': 'Piesaistītās saites mērķis nav pieejams.',
  'streamBError.53e7279cb6': 'Pārdēvētā saite mainītu attēloto tekstu.',
  'streamBError.c6c2d4011f':
    'Kartītes ceļu nevar droši attēlot kā vikisaiti. Kartīte ir saglabāta.',
  'streamBError.7cebc26215': 'Atlasiet vārdus vienā rindā. Kartīte ir saglabāta.',
  'streamBError.9d5338e70f':
    'Nevar droši piesaistīt vārdus kodā vai esošā saitē. Kartīte ir saglabāta.',
  'streamBError.378c4d115b': 'Saites piederības versija nav pieejama.',
  'streamBError.c6b341f583':
    'Sasaistes avots mainījās kartītes pārdēvēšanas laikā. Pirms izmaiņām atveriet to vēlreiz.',
  'streamBError.ae22638387': 'Vietā {v0} nav kartītes. Nekas netika saistīts.',
  'streamBError.c64a25b1e7': 'Sasaistes atkopšana nav pieejama.',
  'streamBError.b4c33a7187':
    'Šajos vecākajos atkopšanas datos nav saglabātās atlases. Atlasiet avotu vēlreiz.',
  'streamBError.5294b23ea9':
    'Sarunas identitātes nav vai tā dublējas. Pirms sasaistīšanas izvēlieties un atveriet avotu vēlreiz.',
  'streamBError.937df32b6e': 'Kartīte vietā {v0} nav pieejama. Nekas netika saistīts.',
  'streamBError.1bf6bcdd28': 'Saglabātais avota ziņojums nav pieejams.',
  'streamBError.fbbba2cf78': 'Pastāvīgais avota enkurs nav pieejams.',
  'streamBError.265ca86a61': 'Šai atlasei jau ir saite uz kartīti.',
  'streamBError.633d52e3cb': 'Avota atveidotājs mainījās. Atlasiet avotu vēlreiz.',
  'streamBError.b82437d2ea': 'Šo saiti nevar noņemt ar tai ierakstīto atcelšanas darbību.',
  'streamBError.04fe344540': 'Zara robeža vairs neatbilst tā turpinājumam',
  'streamBError.fa7d4d15ec': 'Zara robežai nav ierakstīta turpinājuma',
  'streamBError.9fdbe22680': 'Atlasītajam izsaukumam nav ierakstīta rezultāta šai zara robežai',
  'streamBError.c66ba4f778': 'Atlasītais rezultāts neatbilst atbildei pie zara robežas',
  'streamBError.c321617b3f': 'Atlasītajam rezultātam nav asistenta atbildes',
  'streamBError.aba841b1a9': 'Asistenta zara robežai nav ierakstītas atbildes',
  'streamBError.2791c36446':
    'Zara konteksta robežai jāseko asistenta ziņojumam vai pabeigtam izsaukumam',
  'streamBError.2a38171bba': 'Izsaukumam pirms zara robežas nav ierakstīta rezultāta',
  'streamBError.2b71f61299': 'Šī saruna jāatver vēlreiz. Izdariet to pirms izmaiņām.',
  'streamBError.065c492383': 'Saruna mainīta citur. Atveriet to vēlreiz pirms saglabāšanas.',
  'streamBError.40172d0726': 'Saruna tika atvērta. Atjauniniet tās saites sesijā.',
  'streamBError.1a2dbbb5a6': 'Diskusijas atrašanās vietai jābūt ceļam attiecībā pret krātuvi.',
  'streamBError.fa179ed984': 'Pirms mezgla piekļuves apstiprināšanas saglabājiet sarunu',
  'streamBError.427b10788e':
    'Īpašnieka apstiprinājumam jānorāda precīzs konfigurētais piekļuves ieraksts un dalībnieks',
  'streamBError.80385f9f65':
    'Šīs ierīces īpašnieka apstiprinājuma mezgla piekļuvei šajā sarunā nav, vai arī tas ir mainīts vai atsaukts',
  'streamBError.f853b4f079':
    'Atlase šķērso Markdown formatējumu. Atlasiet fragmentu vienā teksta posmā.',
  'streamBError.bafdbeb11b':
    'Atlasītais fragments ir neviennozīmīgs. Atlasiet vairāk apkārtējo vārdu un sāciet jaunu komentāru.',
  'streamBError.eb171d94e0': 'Modeļa atbilde nav pieejama.',
  'streamBError.9647637c1d':
    'Atbilde ir mainījusies. Pieprasiet jaunu priekšlikumu; nekas netika mainīts.',
  'streamBError.fa49b0d63c': 'Atlasītais fragments vairs neatbilst.',
  'streamBError.fcaee3188e': 'Šo versiju vairs nevar atsaukt.',
  'streamBError.b5535ff74d':
    'Nevar garantēt, ka šī labojuma atsaukšana saglabās kartīšu saites. Vispirms noņemiet vai sakārtojiet tās; nekas netika mainīts.',
  'streamBError.80abc63be7': 'Mainīts kopš atsaukšanas momentuzņēmuma: atstāts neskarts',
  'streamBError.4306093b59': 'Mapē ir cits saturs: atstāta neskarta',
  'streamBError.6afac342ef': 'Šī glabātava neatbalsta atsaukšanu ar versijas pārbaudi',
  'streamBError.5712d96570':
    'Mainīts kopš atsaukšanas momentuzņēmuma: {v0}. Šis atjaunošanas solis atteikts',
  'streamBError.fe09e1fe71': 'Saglabātās kopijas vairs nav',
  'streamBError.39ea7818db': 'Nav tukša: paturēta',
  'streamBError.c151463743': 'Atsaukšana ar versijas pārbaudi nav pieejama',
  'streamBError.f23e7f24df': 'Nav saglabātas kopijas, ko atjaunot: {v0}',
  'streamBError.a58f1e0c12':
    'Transkripcijai nav API atslēgas. Pievienojiet OpenRouter atslēgu balss iestatījumos.',
  'streamBError.7fce93039c': 'Transkripcija neizdevās ({v0})',
  'streamBError.b1d3226846': 'Sarunu neizdevās pārbaudīt',
  'streamBError.b33ee5dc76': 'Salīdzinājumam vajadzīga gan bāze (base), gan head.',
  'streamBError.d9d8914a5e': 'Neizdevās aprēķināt salīdzinājumu.',
  'streamBError.c96140e89e':
    'Neizdevās palaist salīdzinājuma aprēķinu. Atveriet katru pusi atsevišķi.',
  'streamBError.8bd81bdfdd': 'Neizdevās ielādēt izmaiņu pieprasījuma failus.',
  'streamBError.72bcafd83f': 'Nederīga mezgla repozitorija atrašanās vieta',
  'streamBError.19af983be6': 'Neizdevās izveidot savienojumu ar mezglu',
  'streamBError.64d6fbbc80':
    'Saglabātā mezgla straume vairs nav atļauta; saglabātos pakārtoto sarunu pierakstus joprojām var atvērt.',
  'streamBError.5c9cd52ff0': 'Attālai savienošanai pārī šajā ierīcē nepieciešams Web Locks',
  'streamBError.6982c7def2': 'Nederīga neizgūstama ierīces atslēga',
  'streamBError.d88eacf052': 'Saglabātā atlase mainījās. Atlasiet fragmentu vēlreiz.',
  'streamBError.925bf88df9': 'Attēlotā atlase mainījās. Atlasiet fragmentu vēlreiz.',
  'streamBError.74479aa0dc': 'Diskusijai ir atrašanās vieta, bet nav identitātes.',
  'streamBError.3603052616':
    'Vecā formāta diskusija ir neviennozīmīga. Pirms atvēršanas norādiet tās identitāti.',
  'streamBError.a32bd46d12': 'Diskusijai ir vairāki īpašnieki. Failu konflikts jāatrisina ar roku.',
  'streamBError.7281f22f0a':
    'Šim vecajam ierakstam nav sarunas, kurai tas pieder. Saturs var piederēt citam autoram; fails paliek neskarts.',
} as const
