/* ΔΩΡΑ ΤΡΟΧΟΥ – ΕΠΕΞΕΡΓΑΣΙΑ ΕΔΩ, μετά τρέξε:  wrangler deploy
   label     = κείμενο στον τροχό (σύντομο)
   weight    = πιθανότητα (μεγαλύτερος αριθμός = βγαίνει πιο συχνά)
   win       = false μόνο αν θες φέτα "χωρίς δώρο" (δεν προτείνεται: ο πελάτης πλήρωσε 3€+)
   daily_max = (προαιρετικό) μέγιστα δώρα αυτού του είδους ανά ημέρα· μετά βγαίνει άλλο δώρο
   Βάλε 6 έως 10 φέτες. Τα παρακάτω είναι ΔΕΙΓΜΑΤΑ. */
export const PRIZES = [
  { label: "Σιρόπι δώρο",     weight: 20, win: true },
  { label: "Σαντιγί δώρο",    weight: 20, win: true },
  { label: "Cookie δώρο",     weight: 15, win: true, daily_max: 5 },
  { label: "-10% έκπτωση",    weight: 15, win: true },
  { label: "Δωρεάν Espresso", weight: 10, win: true, daily_max: 5 },
  { label: "Δωρεάν Φραπέ",    weight: 5,  win: true, daily_max: 3 },
  { label: "Mini Cake δώρο",  weight: 10, win: true, daily_max: 4 },
  { label: "Κουλούρι δώρο",   weight: 5,  win: true, daily_max: 3 }
];
