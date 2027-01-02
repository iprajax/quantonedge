const set = (s: string) => new Set(s.trim().split(/\s+/));

/** Words people use to ask, in English and Hinglish. None of them names a company by itself, even where one has that word as its code. */
export const QUESTION_WORDS = set(`
  a an the and or but if of in on at to by for from with without as is am are was were be been being do does did done has have had having it its this that these those
  there here i me my mine we us our ours you your yours he she they them their his her him who whom whose what which when where why how whats hows whys
  can could should would will shall may might must not no yes ok okay so then than too very also just only still now again ever never always
  any some all each every both either neither none one two three four five six seven eight nine ten few many much more most less least other another such same own
  about above below over under up down out off into onto after before during since until till while between within near around across through per via vs versus like
  tell show give get got find check see look let lets make made take took put use run want wants need needs know think say said please plz pls help explain describe list
  ask hi hello hey thanks thank bhai sir add clear delete remove erase forget remember alert notify
  go goes going gone come came keep kept hold holding held buy buying bought sell selling sold invest investing invested investment investor investors trade trading trader traders add
  fall falls fell fallen falling rise rises rose risen rising drop drops dropped dropping crash crashes crashed crashing jump jumps jumped gain gains gained lose loses losing lost loss losses
  decline declines declined declining surge surged surging slump slumped slide slides slid sliding sink sinks sank sinking slip slips slipped tank tanks tanked tanking plunge plunged plunging
  tumble tumbled tumbling soar soared soaring rally rallied rallying recover recovered recovering climb climbed climbing zoom zoomed double doubles doubled halve halves halved move moves moved moving
  happen happens happened happening reason reasons cause caused behind drive drove doing perform performing performance
  today todays yesterday tomorrow tonight day days daily week weeks weekly month months monthly year years yearly annual annually quarter quarterly hour hours minute minutes morning evening night
  time times date dates recent recently latest current currently live new old next last past previous first second third upcoming soon later ago long short term early late
  january february march april june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec
  monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thurs fri
  share shares stock stocks price prices quote rate rates value values market markets index indices sector sectors company companies firm firms business businesses name names code ticker symbol
  nse bse nifty sensex banknifty finnifty midcap smallcap largecap ipo ipos gmp fii fiis dii diis fpi sebi rbi sip sips emi emis fd fds rd ppf nps etf etfs nav aum amc mf mfs fno futures future options option
  call calls strike strikes expiry lot lots premium pcr oi chain pain ltp cmp pe pb eps roe roce roa cagr xirr ebitda pat eod ath atl vwap rsi macd sma ema dma adx atr var dcf ta
  high highs low lows top bottom best worst good bad better cheap cheapest costly expensive big bigger biggest small smaller smallest large larger largest huge heavy strong weak safe risky risk risks
  open opens opened opening close closes closed closing shut start starts started end ends ended holiday holidays session
  news headline headlines result results earnings profit profits revenue sales growth dividend dividends bonus split splits buyback merger demerger listing listed delisted unlisted filing filings deal deals bulk block
  report reports analysis analyse analyze review opinion view views ideas tip tips advice recommend recommendation suggest suggestion target targets forecast predict prediction outlook
  chart charts graph technical technicals setup trend trends trending breakout breakouts support resistance level levels volume volumes delivery volatility momentum compare comparison difference
  order orders portfolio position positions
  money cash amount amounts rupee rupees rs inr lakh lakhs lac lacs crore crores cr thousand hundred million billion percent percentage pct points point total average avg average sum
  tax taxes taxation ltcg stcg gst budget policy repo inflation gdp cpi economy economic interest loan loans home house car personal mutual fund funds insurance term health premium pension salary income expense expenses
  retire retired retirement corpus goal goals save saving savings spend spending spent earn earning earned calculate calculator calculation
  penny multibagger multibaggers bluechip beginner beginners learn meaning mean means define definition basics guide
  war oil election elections government govt country world global us usa china
  kya kyu kyun kyon kyo kaise kaisa kaisi kaun kab kahan kitna kitne kitni konsa kaunsa hai hain ho hoga hogi honge tha thi the hua hui hue raha rahi rahe gaya gayi gaye gira giri gire girega
  gir girna giraavat badha badhi badhe badhega badh chadha chadh utha uthega upar niche neeche ka ki ke ko se me mein mai main par pe tak aaj kal parso abhi ab phir fir aur ya nahi nahin na mat bhi hi toh to
  karna karu karo kare karun kar karke kiya lena lelu lu le lo len becha bechu bechna bech kharida kharidu kharidna kharid paisa paise rupaye rupaya bhav daam dam bazaar bazar mera mere meri maine mujhe hum humein apna apne
  batao bata bataiye dikhao dikha chahiye chahie sakta sakte sakti accha achha acha bura sabse zyada jyada kam badiya bolo samjhao samjha dena de do dedo wala wale wali lag laga lagta mila milega
  doob duba khula khulega khulta band bandh chalu chutti kitney
`);

/**
 * Commodities, asset words and sectors. People asking for "gold price" or "coal stocks" mean the thing, not the small company or
 * fund that uses the word as its code; only "@GOLD" means the fund.
 */
export const THING_WORDS = set(`
  gold silver copper zinc aluminium aluminum nickel lead steel iron metal metals crude gas coal petrol diesel power energy electricity solar wind renewable renewables green ev evs battery
  cement cements sugar cotton rubber tea coffee rice wheat dollar dollars usd euro eur pound gbp yen yuan dirham currency forex bitcoin crypto
  bank banks banking finance financial financials nbfc nbfcs fintech capital credit cards card auto autos automobile automobiles tech technology technologies software pharma pharmaceutical healthcare hospital hospitals
  fmcg consumer consumption durables retail realty property estate infra infrastructure construction engineering defence defense railway railways rail shipping aviation airline airlines hotel hotels tourism travel
  media telecom textile textiles chemical chemicals fertiliser fertilisers fertilizer fertilizers paint paints tyre tyres logistics transport agri agriculture jewellery electronics semiconductor semiconductors psu psus
  bond bonds gilt gilts gsec treasury bill bills commodity commodities equity equities debt liquid arbitrage hybrid flexi flexicap gaming life national international india indian indias bharat
  quality alpha beta real cap caps mid blue chip regular direct ai next50 top10 top20 lowvol
`);

/**
 * Everyday words that are also the code or the first word of a listed company. In small letters they count as the company only
 * beside "share price", "stock", "ltd" and the like: "trust share price" is a company, "can I trust this" is not.
 */
export const EVERYDAY_WORDS = set(`
  accelerate accuracy ace acme action active advance advanced affordable alliance allied amber ambitious angel apt arc arise arrow art artificial aspire asset associated assam available avenue awl axel
  baba bang baron beacon bella bits black bliss bloom bombay boss boston brand bridge bright brisk butterfly california campus cams captain care career celebrity central century chartered choice chrome citizen
  city classic clean cloud coastal comfort command commercial competent complete computer concord confidence cons consecutive consolidated container continental control corona corporate cosmic craftsman crazy
  creative crest crown crystal cub cube cupid data deem deep del delta desi dev devoted diamond digital dish dolphin doms dynamic earth east eastern easy elegant elevate embassy emergent empire empower endurance
  engineers enterprise entertainment epic escorts eternal excel excellent explicit fact family farm federal fine flair flex focus force fortune foundry fourth franklin frontier fusion futuristic
  game garden garment gateway ge gem general generic genus german glance gland glass globe goa golden grand graphite gravity great gulf guru happiest happy harmony heads healthy heritage hero highway hit horizon
  housing ice icon idea identical incredible ind industrial infinity influx informed innovative inspire integrated integrity intense inter interactive ion jackson jet jumbo jungle jupiter justo karma key kings knack
  knowledge lake landmark laser leading leap lemon liberty lime lincoln link looks lords lotus lux luxury mac magnum maha maharaja majestic makers man mangal mankind marathon marble marine mask mason master max mcx
  medico mercury meta metropolis mil milestone milky millennium modern monarch mother motor mrs music mystic natural navigant network noble north northern nova nucleus oasis ocean oceanic olympic omega onward
  oracle orange orbit organic orient oriental oval pace pacific page palm pan panorama paramount park pearl peninsula peoples permanent persistent photon pine pioneer platinum plaza popular port precision
  premier prestige prime prince priority prism pro prospect prudent purple pyramid quantum quest quick quint race radiant rain rainbow raja ram rapid raw rays recode regal regent reliable resonance response
  responsive restaurant retina rich rites royal royale ruby safety saffron sail saint sam sapphire scan sea seasons service services shakti sharp shelter shine shiv shoppers sigma signature signet silicon simplex singer
  sky smart social solid source south southern sovereign space span spar spectrum spice square standard star stellar step sterling storage stove stride strides string summit sun sunrise sunshine super superior
  supreme switch synergy systematic taj team thomas thrive tiger toss totem track trans transformers tree trinity true trust tube unified union unique unison united universal upsurge urban vantage venus viceroy
  vintage virtual vision vista vital vivid west western wheels white wires wonder worth zeal zenith zodiac zone
  multi metro benchmark people season state states client cyber swing screener monte montecarlo fashion food foods trend trends travel trail pulse street
  mumbai delhi kolkata chennai bengaluru bangalore hyderabad pune ahmedabad surat jaipur nagpur gujarat punjab bengal kerala karnataka tamil maharashtra rajasthan
  kumar sharma gupta shah singh patel jain agarwal rahul raj vijay prakash shankar mahesh ankit krishna surya sai shree
  asian emerald galaxy intellect james john madras mantra martin nexus oxford panther paragon parker paul robust route speciality stanley switching travels triumph valor victoria visa wealth
`);
