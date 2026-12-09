# Distribution App — Apni Hosting Par Lagane Ki Guide

Ye aap ke distribution business ki mukammal app hai: companies, products,
real-time stock (inventory), shops, shop-to-shop booking, invoice
(INV-0001...), payments, baaki balance, aaj ki report, aur har worker ki
alag Login ID. App bilkul khaali shuru hoti hai — sab kuch aap khud add
karein ge.

## Technology (kyun ye chuni)

- **Node.js (version 22.5 ya us se naya) + SQLite database** — koi extra
  package install nahi karna, database file khud ban jati hai.
- Is liye hosting par sirf Node.js chahiye. Aam sasti **PHP wali shared
  hosting (cPanel) par ye nahi chalegi** — aap ko **Node.js hosting ya
  chhota VPS** lena hoga (Pakistan mein kai companies Node hosting deti
  hain; VPS bhi sasta mil jata hai).
- Passwords/PIN mehfooz (hashed) save hote hain, har worker sirf apni ID
  se login karta hai, aur delete/worker wale kaam sirf admin kar sakta hai.

## Hosting par lagane ke steps

### Option A: Node.js hosting (cPanel mein "Setup Node.js App" wala)
1. Hosting lein jis mein **Node.js** aur **free SSL (HTTPS)** ho.
2. Is ZIP ko hosting ke file manager mein upload karke extract karein
   (masalan `distribution-app` folder mein).
3. cPanel mein **Setup Node.js App** kholein:
   - Node version: **22 ya naya** select karein.
   - Application root: wo folder jahan files extract ki hain.
   - Application startup file: `server.js`
4. **Run NPM Install** dabane ki zaroorat nahi (koi package nahi hai).
5. App **Start/Restart** karein.
6. Apna domain/subdomain kholein — pehli dafa **Admin setup** screen
   aayegi. Apna naam, Login ID aur PIN banayein. Bas, app tayyar hai.

### Option B: VPS (Ubuntu)
1. VPS par Node.js 22+ install karein: `curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash - && sudo apt install -y nodejs`
2. ZIP upload karke extract karein, phir folder mein: `node server.js`
3. App hamesha chalti rahe, is ke liye PM2 use karein:
   `npm i -g pm2 && pm2 start server.js --name distribution && pm2 save`
4. Domain ko VPS se jodein aur free SSL (Let's Encrypt / Certbot) lagayein.
   Nginx reverse proxy se port 3000 par bhej dein.

### Settings (.env)
`.env.example` dekhein. Zaroorat ho to hosting ke environment variables
mein `PORT` set karein (hosting aksar khud deti hai). Database file
`data.sqlite` app ke folder mein khud ban jati hai — **is file ka backup
zaroor rakhein**, saara data isi mein hai.

## Mobile par install karna (App ki tarah) 📱

Hosting par lagne ke baad:
1. Phone ke **Chrome** browser mein apni website kholein (HTTPS wali).
2. Chrome menu (**⋮**) dabayein → **"Add to Home Screen"** ya
   **"Install App"** select karein.
3. Home screen par app ka icon ban jayega — bilkul app ki tarah khulegi,
   full screen, bina browser bar ke.
4. **Internet se connect:** aap aur aap ke saare workers kahin se bhi
   internet par apni apni Login ID se login kar sakte hain. Stock aur
   balance hamesha real-time fresh nazar aayega (data cache nahi hota).
5. **HTTPS lazmi hai** mobile install ke liye — zyada tar hosting free
   SSL deti hai, wo on kar lein.

Har worker ko bhi yehi tareeqa bata dein: website kholo, Add to Home
Screen karo, apni ID se login karo.

## Roz ka istemal

1. **Pehli dafa:** Admin banayein (upar wala step).
2. **More tab:** har worker ki alag Login ID + PIN banayein.
3. **Stock tab:** pehle Companies add karein, phir har company ke
   products (rate, shuru ka stock). Stock +/- se maal aane/jaane par
   stock update karein. Kam stock wale products laal nishan se nazar
   aate hain.
4. **Shops tab:** shops add karein (delete bhi ho sakti hain, admin se).
5. **Booking tab:** shop select karein, products + quantity + rate
   daalein, chahein to sath **invoice** bhi banayein (discount ke sath).
   Stock khud kam ho jata hai, shop ka baaki balance barh jata hai, aur
   booking par worker ka naam likha jata hai.
6. **Invoice:** booking se baad mein bhi ban sakti hai; print/PDF aur
   WhatsApp ke liye copy bhi ho sakti hai; discount edit ya ghalat
   invoice delete (admin) bhi mumkin hai.
7. **Payment tab:** shop se paisay milein to yahan likhein, balance kam
   ho jayega.
8. **Home tab:** aaj ki bookings, aaj ki sale, kul baaki aur kam stock
   ki report.

## Backup
`data.sqlite` file ko waqtan fawaqtan download karke mehfooz rakhein.
Nayi hosting par shift karna ho to yehi file wahan rakh dein, saara data
waisa ka waisa aa jayega.
