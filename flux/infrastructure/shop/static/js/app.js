// Dopamine Shop — storefront logic.
//
// Card 6ef2d12d (edge CSP follow-up of 5b9edc12): this code shipped as a 34 kB
// inline <script> with inline on* handlers in index.html. Edge CSP is
// `script-src 'self'`, which refuses both, so the page rendered and every
// button was dead. It is now a same-origin file (<script src="/app.js" defer>)
// and every handler is data-action + one delegated click listener — the
// pattern proven on meals.becklab.cloud (5669798) and admin-panel (c9ba0ac).

// Attribute-value escape for data-* injected into template literals.
function escAttr(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// ============ PRODUCT DATA ============
const AISLES = [
  {
    id: 'essentials',
    name: 'Things You Need But Don\'t',
    emoji: '🛒',
    count: 0,
    products: [
      { name: 'Adequate Desk Plant', price: 24.99, desc: 'Looks alive from a distance.', emoji: '🪴', rating: 4, reviews: [{user:'Karen M.',stars:5,quote:'My therapist says I need greenery. This works.'},{user:'Dave L.',stars:3,quote:'It\'s a plastic cactus but it\'s all I can manage.'},{user:'Priya S.',stars:4,quote:'Barely alive, just like me. We bond.'}], badge:'bestseller',stock:3 },
      { name: 'Premium Silence', price: 149.99, desc: 'Noise-canceling. Not actually noise-canceling.', emoji: '🔇', rating: 5, reviews: [{user:'Alex R.',stars:5,quote:'I can still hear my neighbors. But I FEEL like I can\'t.'},{user:'Sam T.',stars:4,quote:'Great for the aesthetic of silence.'}], badge:'bestseller',stock:1 },
      { name: 'Adequate Wi-Fi', price: 7.99, desc: 'Works if you stand in one spot.', emoji: '📶', rating: 3, reviews: [{user:'Mike B.',stars:3,quote:'Moved two feet left and it died. Trustworthy.'},{user:'Jen W.',stars:4,quote:'Perfect for standing in the kitchen staring at the router.'}], stock:99 },
      { name: 'Indoor Fresh Air', price: 12.50, desc: 'Pulled from someone else\'s window.', emoji: '🌬️', rating: 4, reviews: [{user:'Tom H.',stars:4,quote:'Tastes like Paris, maybe.'},{user:'Lisa P.',stars:3,quote:'A bit windy. Could use more clouds.'}], stock:50 },
      { name: 'Reasonable Ambition', price: 18.00, desc: 'Sustainable. Won\'t burn out by Tuesday.', emoji: '🔥', rating: 4, reviews: [{user:'Chris N.',stars:4,quote:'Bought this for Q1. Still has some left in Q3.'},{user:'Amy K.',stars:5,quote:'The perfect amount. Not too ambitious, not lazy.'}], stock:7 },
      { name: 'Generic Confidence', price: 34.00, desc: 'Open box. Box was opened.', emoji: '💪', rating: 4, reviews: [{user:'Ryan G.',stars:4,quote:'I put it on and immediately said "let\'s go" three times.'},{user:'Nina F.',stars:3,quote:'Slight whiff of desperation in the packaging.'}], stock:2 },
      { name: 'Decent Posture', price: 29.99, desc: 'Doesn\'t fix anything. Just reminds you.', emoji: '🧍', rating: 3, reviews: [{user:'Omar S.',stars:3,quote:'Good for 20 minutes, then I slouch again.'},{user:'Eva M.',stars:4,quote:'Comes with a cute little sticker reminder.'}], stock:15 },
      { name: 'Slightly Charged Phone', price: 5.00, desc: 'About 4%. Good enough for the walk home.', emoji: '🔋', rating: 5, reviews: [{user:'Leo D.',stars:5,quote:'That 4% feels like a million bucks.'},{user:'Sophie B.',stars:4,quote:'Rushed to buy. Will come back when it\'s empty.'}], stock:100 },
    ]
  },
  {
    id: 'luxuries',
    name: 'Small Luxuries',
    emoji: '✨',
    count: 0,
    products: [
      { name: 'Executive Nodding', price: 59.99, desc: 'Perfect for Zoom calls. Makes you look busy.', emoji: '😌', rating: 5, reviews: [{user:'VP Karen',stars:5,quote:'My team thinks I\'m leading a meeting. I\'m actually grocery shopping.'},{user:'Dave Manager',stars:5,quote:'Got promoted after using this for one standup.'}], badge:'bestseller',stock:4 },
      { name: 'Fancy Water', price: 8.00, desc: 'Tap water in a mason jar. With ice.', emoji: '🧊', rating: 4, reviews: [{user:'Wellness Wendy',stars:5,quote:'Tastes like $8.'},{user:'Skeptic Stan',stars:3,quote:'It\'s water. It\'s tap. But damn if it doesn\'t taste fancy.'}], stock:20 },
      { name: 'Genuine Enthusiasm', price: 9.99, desc: 'Comes in a tiny jar. Shakes well.', emoji: '🧪', rating: 3, reviews: [{user:'Sad Steve',stars:4,quote:'One shake and I was motivated for approximately 47 minutes.'},{user:'Brenda H.',stars:2,quote:'A bit too enthusiastic. My cat was nervous.'}], stock:12 },
      { name: 'Mildly Productive Day', price: 42.00, desc: 'Limited edition. Don\'t waste it.', emoji: '📋', rating: 5, reviews: [{user:'Procrastinating Pat',stars:5,quote:'Did one thing and a half. Felt like a champion.'},{user:'Burnout Barry',stars:5,quote:'I know this one. It\'s precious.'}], badge:'limited',stock:3 },
      { name: 'Premium Cough Drop', price: 6.50, desc: 'For a cough you may or may not have.', emoji: '🍬', rating: 3, reviews: [{user:'Coughy Cathy',stars:3,quote:'It\'s a cough drop. What am I reviewing?'},{user:'Healthy Hank',stars:4,quote:'Bought it for prevention. Will use it next March.'}], stock:30 },
      { name: 'Digital Sunset', price: 19.99, desc: 'Watch one. From your desk.', emoji: '🌅', rating: 4, reviews: [{user:'Desk Dweller',stars:4,quote:'Played it on my second monitor during lunch. Feels like vacation.'},{user:'Nature Nina',stars:5,quote:'Better than my actual sunset because it doesn\'t get buggy.'}], stock:8 },
      { name: 'Overpriced Candle', price: 38.00, desc: 'Smells like "a bookstore in autumn."', emoji: '🕯️', rating: 4, reviews: [{user:'Cozy Carl',stars:5,quote:'Lit it and immediately wrote a poem.'},{user:'Budget Beth',stars:3,quote:'I burned through $38 in 4 hours. Worth it.'}], stock:6 },
      { name: 'Artisanal Ice Cubes', price: 14.00, desc: 'Clear. Crystal. Perfectly spherical.', emoji: '🧊', rating: 4, reviews: [{user:'Whiskey Will',stars:4,quote:'My gin tonic looks like it belongs in a magazine.'},{user:'Water Walter',stars:3,quote:'They melt slower. Or maybe that\'s just marketing.'}], stock:11 },
    ]
  },
  {
    id: 'trinkets',
    name: 'Impressive Trinkets',
    emoji: '🎪',
    count: 0,
    products: [
      { name: 'Fidget Cube (Vintage)', price: 22.00, desc: 'The original. Still clicks satisfactorily.', emoji: '🎲', rating: 4, reviews: [{user:'Anxious Andy',stars:4,quote:'My coworkers think I\'m thinking. I\'m just clicking.'},{user:'Office Olivia',stars:5,quote:'Best desk toy that isn\'t a desk toy.'}], badge:'bestseller',stock:7 },
      { name: 'Paperweight (Heavy)', price: 16.00, desc: 'Holds down papers. Also feels heavy.', emoji: '📎', rating: 3, reviews: [{user:'Paper Paul',stars:3,quote:'It\'s a rock. A very heavy rock.'},{user:'Minimal Mary',stars:4,quote:'I don\'t need paper. I need the feeling of heaviness.'}], stock:18 },
      { name: 'Desk Shrub', price: 11.00, desc: 'Bigger than the adequate plant. Smaller than a tree.', emoji: '🌿', rating: 4, reviews: [{user:'Plant Parent Pete',stars:4,quote:'It\'s between a succulent and a bush. The perfect middle.'},{user:'Brown Thumb Beth',stars:3,quote:'Keeps me alive. I keep it alive. A beautiful mutualism.'}], stock:4 },
      { name: 'Stress Ball (Beef)', price: 9.50, desc: 'Squeezes. Comes back. Just like your problems.', emoji: '🫏', rating: 4, reviews: [{user:'Worked Wendy',stars:5,quote:'Squeeze it and imagine your inbox.'},{user:'Chill Carl',stars:4,quote:'The texture is remarkable. Like a tiny muscular cow.'}], stock:15 },
      { name: 'A Small Sculpture', price: 45.00, desc: 'Abstract. Meaning unclear. Costs extra.', emoji: '🗿', rating: 5, reviews: [{user:'Art Critic Amy',stars:5,quote:'It speaks to the human condition.'},{user:'Budget Bob',stars:4,quote:'I have no idea what it is. That\'s the point, right?'},{user:'Interior Ivy',stars:5,quote:'Transformed my bookshelf into a gallery.'}], badge:'art',stock:2 },
      { name: 'Keychain Flashlight', price: 4.99, desc: 'Brighter than your phone. Smaller than your hopes.', emoji: '🔦', rating: 3, reviews: [{user:'Dark Dave',stars:3,quote:'Good for finding the bottom of a purse.'},{user:'Survival Sam',stars:4,quote:'Barely fits on my keys. Barely works. Perfect.'}], stock:40 },
      { name: 'Magnetic Poetry Set', price: 13.00, desc: 'Words are weak. Feelings are strong.', emoji: '🧲', rating: 4, reviews: [{user:'Poet Pete',stars:4,quote:'"coffee / is / not / a / meal" — my masterpiece.'},{user:'Fridge Fran',stars:3,quote:'Three words missing and it would be Shakespeare.'}], stock:9 },
      { name: 'Mini Basketball Hoop', price: 15.99, desc: 'For desk shots. For desk regrets.', emoji: '🏀', rating: 4, reviews: [{user:'Shooter Steve',stars:4,quote:'Swished one. Missed 47. The miss rate is real.'},{user:'Boss Brenda',stars:5,quote:'My boss caught me and said "that\'s it." I said "that\'s all."'},], stock:6 },
    ]
  },
  {
    id: 'services',
    name: 'Services That Feel Like Products',
    emoji: '🎫',
    count: 0,
    products: [
      { name: 'One Compliment', price: 3.00, desc: 'Delivered by a stranger. No follow-up required.', emoji: '👏', rating: 5, reviews: [{user:'Shy Sam',stars:5,quote:'A stranger told me my shoes were nice. I cried a little.'},{user:'Cynic Carol',stars:4,quote:'I know it\'s $3 for one compliment but it felt genuine.'}], stock:999 },
      { name: 'High Five (Delivered)', price: 8.00, desc: 'Someone slaps their palm at your direction.', emoji: '✋', rating: 4, reviews: [{user:'Touchy Tom',stars:5,quote:'The sound echoed. Felt powerful.'},{user:'Reserved Rachel',stars:3,quote:'A bit too enthusiastic. Felt like my hand was too slow.'}], stock:200 },
      { name: 'Silent Applause', price: 12.00, desc: 'Hands clapping. No sound. Very dramatic.', emoji: '👏', rating: 5, reviews: [{user:'Theater Ted',stars:5,quote:'Standing ovation energy. Zero volume.'},{user:'Quiet Quinn',stars:5,quote:'Finally, applause that respects my neighbor\'s sleep.'}], stock:150 },
      { name: 'Nod of Agreement', price: 2.50, desc: 'Someone nods at your idea. Even bad ones.', emoji: '🙂', rating: 4, reviews: [{user:'Idea Ian',stars:4,quote:'I presented my idea for a spoon with a fork end. He nodded.'},{user:'Skeptical Sue',stars:3,quote:'It felt slightly patronizing. But $2.50.'}], stock:500 },
      { name: 'Therapeutic Sigh', price: 5.00, desc: 'One genuine sigh. No judgment.', emoji: '😮‍💨', rating: 5, reviews: [{user:'Stressed Steve',stars:5,quote:'The sigh hit all the right frequencies. Like ASMR but real.'},{user:'Sigh Sister',stars:5,quote:'I order this weekly. It\'s my treat.'}], badge:'bestseller',stock:300 },
      { name: 'Virtual High Five', price: 0.01, desc: 'Slaps the air near your screen. Almost there.', emoji: '👋', rating: 3, reviews: [{user:'Almost Andy',stars:3,quote:'It was... air. Right next to my hand. Good enough.'},{user:'Touchy Tina',stars:2,quote:'Missed by 2mm. Almost felt it.'}], stock:9999 },
      { name: 'Backpat (Priority)', price: 15.00, desc: 'Two pats on the back. No turning into a shoulder.', emoji: '🤝', rating: 5, reviews: [{user:'Pat Recipient',stars:5,quote:'Felt seen. Felt validated. Felt like someone was there.'},{user:'Pat Giver',stars:5,quote:'Two pats. Firm but not aggressive. My specialty.'}], stock:100 },
      { name: 'Wink (Delivered)', price: 4.00, desc: 'One wink. From someone you\'ll never meet.', emoji: '😉', rating: 4, reviews: [{user:'Wink Willie',stars:4,quote:'The winker looked mischievous. I felt conspiratorially bonded.'},{user:'Double Blink Dana',stars:5,quote:'I waited for the second wink. It came. I was ready.'}], stock:400 },
    ]
  },
  {
    id: 'abstract',
    name: 'Abstract Concepts',
    emoji: '🌀',
    count: 0,
    products: [
      { name: 'Closure', price: 99.00, desc: 'That feeling when something ends. Wrapped securely.', emoji: '📦', rating: 5, reviews: [{user:'Healed Hank',stars:5,quote:'Opened it and finally understood my childhood.'},{user:'Stuck Sarah',stars:4,quote:'It was in the box. But I need therapy to open it.'}], stock:5 },
      { name: 'Main Character Energy', price: 25.00, desc: 'Instantly makes you feel like you\'re in a movie.', emoji: '🎬', rating: 5, reviews: [{user:'Protagonist Pam',stars:5,quote:'Wore it to the grocery store. The cashier looked at me differently.'},{user:'Extra Ethan',stars:4,quote:'I\'m not the main character but my friend is.'}], badge:'bestseller',stock:8 },
      { name: 'Vibes', price: 0.01, desc: 'Immeasurable. Indescribable. $0.01.', emoji: '🌈', rating: 5, reviews: [{user:'Vibe Checker',stars:5,quote:'The vibes are immaculate.'},{user:'Negative Nancy',stars:4,quote:'I was in a bad mood but the vibes were nice.'}], stock: Infinity },
      { name: 'A Good Nap', price: 18.00, desc: 'Uninterrupted. No dreams. Just rest.', emoji: '😴', rating: 5, reviews: [{user:'Tired Tina',stars:5,quote:'Woke up refreshed. Didn\'t dream about spreadsheets.'},{user:'Napper Nate',stars:5,quote:'Delivered right to my bed. Knocked softly.'}], stock:20 },
      { name: 'Sunday Feeling', price: 35.00, desc: 'That pre-Monday calm. Limited supply.', emoji: '🌤️', rating: 4, reviews: [{user:'Monday Mike',stars:4,quote:'Drank it Monday morning. Felt like it was Sunday for exactly 11 minutes.'},{user:'Weekend Wendy',stars:5,quote:'The last drops taste like hope.'}], badge:'limited',stock:4 },
      { name: 'Imposter Syndrome', price: 15.00, desc: 'Feels like you don\'t belong. But you do. Kind of.', emoji: '🎭', rating: 3, reviews: [{user:'Fake It Frank',stars:3,quote:'I put this on and immediately questioned if I bought the right thing.'},{user:'True Tina',stars:4,quote:'It\'s heavy. The weight of existing is real.'}], stock:12 },
      { name: 'First Day of Vacation', price: 55.00, desc: 'That feeling when you haven\'t started worrying yet.', emoji: '✈️', rating: 5, reviews: [{user:'Jetsetter Jan',stars:5,quote:'Opened the box and immediately booked a hotel. In my own city.'},{user:'Panic Pat',stars:4,quote:'Lasted 45 minutes before I remembered the email inbox.'}], stock:7 },
      { name: 'That Song At 2AM', price: 2.00, desc: 'The one that takes you back. No context.', emoji: '🎵', rating: 5, reviews: [{user:'Nostalgia Nick',stars:5,quote:'It was a song I hadn\'t heard in 12 years. It was everything.'},{user:'2AM Annie',stars:5,quote:'Listened at 2AM. Of course I did.'}], stock:9999 },
    ]
  },
  {
    id: 'food',
    name: 'Fictional Food',
    emoji: '🍽️',
    count: 0,
    products: [
      { name: 'Deconstructed Toast', price: 16.00, desc: 'Bread, butter, and toast. Separately presented.', emoji: '🍞', rating: 4, reviews: [{user:'Foodie Fran',stars:4,quote:'The toast was on the left. The bread was on the right. The butter was judging us.'},{user:'Minimalist Max',stars:3,quote:'I paid $16 for bread that\'s just... bread.'}], stock:10 },
      { name: 'Water, But Artisanal', price: 12.00, desc: 'From a spring. That you made. In a glass.', emoji: '💧', rating: 3, reviews: [{user:'Hydrated Harry',stars:3,quote:'It\'s water. But if I squint, it\'s wine.'},{user:'Chef Carol',stars:4,quote:'Pairs well with other water.'}], stock:25 },
      { name: 'Crouton (Gourmet)', price: 7.50, desc: 'Bread but louder. Serves as a salad topper.', emoji: '🥖', rating: 4, reviews: [{user:'Salad Sally',stars:4,quote:'The crunch is exceptional. The price is not.'},{user:'Crouton Craig',stars:5,quote:'I ate it straight. It was perfect.'}], stock:15 },
      { name: 'Adequate Rice', price: 9.00, desc: 'Not the best rice. Not the worst. Adequate.', emoji: '🍚', rating: 3, reviews: [{user:'Cooking Carl',stars:3,quote:'It\'s rice. It does rice things.'},{user:'Gourmet Greg',stars:2,quote:'Could use more flavor. Could be anything.'}], stock:30 },
      { name: 'Midnight Snack (Boxed)', price: 22.00, desc: 'Everything you want at 1AM. In a box.', emoji: '🌙', rating: 5, reviews: [{user:'Night Owl Nora',stars:5,quote:'Opened at 1:14AM. Changed my life. My fridge was empty.'},{user:'Diet Dave',stars:4,quote:'Ate it at 1AM. Didn\'t feel bad. That\'s the magic.'}], badge:'bestseller',stock:8 },
      { name: 'Farewell Soup', price: 19.00, desc: 'Souped up. Ready to go. It\'s leaving.', emoji: '🍜', rating: 4, reviews: [{user:'Soup Steve',stars:4,quote:'Drank it as it was leaving. Poignant.'},{user:'Farewell Fiona',stars:3,quote:'It tasted like the end of something. And dinner.'}], stock:6 },
      { name: 'Leftover Pizza (Cold)', price: 5.00, desc: 'The best pizza you\'ll ever eat. It\'s cold though.', emoji: '🍕', rating: 5, reviews: [{user:'Pizza Pete',stars:5,quote:'Cold pizza at 3AM > hot pizza at 3PM. Science.'},{user:'Microwave Mary',stars:5,quote:'Heated it. Now it\'s $6.50. Value.'}], stock:12 },
      { name: 'Vibes (Edible)', price: 14.00, desc: 'You can eat them. They taste like nothing. Perfect.', emoji: '🍬', rating: 4, reviews: [{user:'Snack Sam',stars:4,quote:'Tastes like... nothing. Like the vibe of nothing.'},{user:'Foodie Frank',stars:5,quote:'I don\'t know what I just ate. But I felt it.'}], stock:50 },
    ]
  },
  {
    id: 'seasonal',
    name: 'Seasonal & Occasional',
    emoji: '🎄',
    count: 0,
    products: [
      { name: 'Spring (Digital)', price: 30.00, desc: 'Flowers, warmth, bees. All pixelated.', emoji: '🌸', rating: 4, reviews: [{user:'Plant Person',stars:4,quote:'My screen smells like lavender.'},{user:'Allergic Alex',stars:5,quote:'Spring without pollen. A miracle.'}], stock:20 },
      { name: 'Summer Vibes', price: 25.00, desc: 'Sweat, sunscreen, and good lighting.', emoji: '☀️', rating: 4, reviews: [{user:'Beach Barry',stars:4,quote:'Applied it. Felt warm. Not quite a vacation.'},{user:'AC Annie',stars:3,quote:'Good vibes. Bad humidity.'}], stock:15 },
      { name: 'Autumn Leaves (Bag)', price: 18.00, desc: 'Real leaves. In a bag. Crinkly.', emoji: '🍂', rating: 5, reviews: [{user:'Cozy Carl',stars:5,quote:'The crinkle is unmatched.'},{user:'Rake Rick',stars:4,quote:'I have leaves. I have a bag. I need a rake.'}], stock:25 },
      { name: 'Winter Cuddles', price: 40.00, desc: 'Warm. Slight drool. Refundable.', emoji: '🫂', rating: 5, reviews: [{user:'Cuddle Carol',stars:5,quote:'Best purchase this year. My cat approved.'},{user:'Cold Chad',stars:4,quote:'Warm. The drool is character.'}], stock:8 },
      { name: 'New Year\'s Resolution', price: 5.00, desc: 'Printed on paper. Expires January 2nd.', emoji: '🎯', rating: 3, reviews: [{user:'Gym Gary',stars:3,quote:'Framed it. Forgot about it.'},{user:'Optimistic Oscar',stars:4,quote:'I still have it. February 3rd.'}], stock:100 },
      { name: 'Halloween Candy (Bowl)', price: 12.00, desc: 'A bowl. With one piece of candy. And vibes.', emoji: '🎃', rating: 4, reviews: [{user:'Candy Cathy',stars:4,quote:'One candy. The bowl is the gift.'},{user:'Ghost Greg',stars:3,quote:'Trick or treat? The bowl was the treat. The candy was the trick.'}], stock:3 },
      { name: 'Christmas Spirit', price: 45.00, desc: 'Makes you want to call your mom. And buy gifts.', emoji: '🎄', rating: 5, reviews: [{user:'Spirit Sue',stars:5,quote:'Called 14 family members. Bought 8 gifts. Felt alive.'},{user:'Scrooge Sam',stars:4,quote:'Even I wanted to buy someone a gift. That\'s Christmas spirit.'}], badge:'seasonal',stock:5 },
      { name: 'April Fool\'s (Prank)', price: 8.00, desc: 'Surprises you. You\'re the prank.', emoji: '🤡', rating: 4, reviews: [{user:'Fooled Fred',stars:4,quote:'Bought this and immediately forgot why.'},{user:'Prankster Pat',stars:5,quote:'I was the prank. I am the prank.'}], stock:4 },
    ]
  }
];

// ============ STATE ============
let cart = [];
let recentlyViewed = [];
let currentAisle = null;

// ============ INIT ============
function init() {
  renderAisles();
  startDealTimer();
  updateCartCount();
}

// ============ DEAL TIMER (never expires) ============
function startDealTimer() {
  const el = document.getElementById('dealTimer');
  let h = 23, m = 59, s = 59;
  setInterval(() => {
    s--;
    if (s < 0) { s = 59; m--; }
    if (m < 0) { m = 59; h--; }
    if (h < 0) { h = 23; m = 59; s = 59; }
    el.textContent = `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  }, 1000);
}

// ============ RENDER AISLES ============
function renderAisles() {
  currentAisle = null;
  const app = document.getElementById('app');
  app.innerHTML = `
    <section class="hero">
      <div class="tagline-pill"><span class="dot"></span> Now accepting imaginary money</div>
      <h1>Dopamine <span class="accent">Shop</span></h1>
      <p>Every collection is a fake store. Fill a cart, check out for $0.00, and nothing ever ships.</p>
      <p style="color:var(--text2);font-size:.9rem;font-style:italic">🛒 Free shipping on all $0 orders</p>
    </section>
    <section class="aisles-section">
      <h2>Browse the Aisles</h2>
      <p>Pick a shelf. Pick a life. Nothing will arrive.</p>
      <div class="aisle-grid">
        ${AISLES.map(a => `
          <div class="aisle-card" data-action="open-aisle" data-aisle="${a.id}">
            <span class="emoji">${a.emoji}</span>
            <div class="name">${a.name}</div>
            <div class="count">${a.products.length} items</div>
          </div>
        `).join('')}
      </div>
    </section>
    ${recentlyViewed.length > 0 ? renderRecentlyViewed() : ''}
    <footer>
      <p>Dopamine Shop — Shop everything. Buy nothing.</p>
      <p style="margin-top:8px">No returns. No refunds. No products. No delivery. No problems.</p>
      <p style="margin-top:4px;font-size:.72rem">© 2026 Dopamine Shop LLC (Limited Liability Company, probably)</p>
    </footer>
  `;
}

// ============ OPEN AISLE ============
function openAisle(id) {
  const aisle = AISLES.find(a => a.id === id);
  if (!aisle) return;
  currentAisle = id;
  const app = document.getElementById('app');
  app.innerHTML = `
    <section class="products-section">
      <div class="products-header">
        <button class="back-btn" data-action="home">← All Aisles</button>
        <h2>${aisle.emoji} ${aisle.name}</h2>
      </div>
      <div class="product-grid">
        ${aisle.products.map((p, i) => renderProductCard(p, i)).join('')}
      </div>
    </section>
    ${recentlyViewed.length > 0 ? renderRecentlyViewed() : ''}
    <footer>
      <p>Dopamine Shop — Shop everything. Buy nothing.</p>
      <p style="margin-top:8px">No returns. No refunds. No products. No delivery. No problems.</p>
    </footer>
  `;
}

// ============ GO HOME ============
function goHome() {
  renderAisles();
  window.scrollTo({ top: 0 });
}

// ============ RENDER PRODUCT CARD ============
function renderProductCard(product, index) {
  const stars = '★'.repeat(product.rating) + '☆'.repeat(5 - product.rating);
  const reviewsHtml = product.reviews.length > 0 ? `
    <button class="reviews-toggle" data-action="toggle-reviews">
      ${product.reviews.length} reviews ▾
    </button>
    <div class="review-popup" style="display:none">
      ${product.reviews.map(r => `
        <div class="review">
          <div class="stars">${'★'.repeat(r.stars)}${'☆'.repeat(5-r.stars)}</div>
          <div class="quote">"${r.quote}"</div>
        </div>
      `).join('')}
    </div>
  ` : '';

  let badgeHtml = '';
  if (product.badge === 'bestseller') badgeHtml += '<span class="badge bestseller">Bestseller</span>';
  if (product.stock <= 3 && product.stock > 0) badgeHtml += '<span class="badge low-stock">Only ' + product.stock + ' left!</span>';
  if (product.badge === 'limited') badgeHtml += '<span class="badge low-stock">Limited Edition</span>';

  const inCart = cart.find(c => c.name === product.name);
  const cartClass = inCart ? 'add-cart-btn added' : 'add-cart-btn';
  const cartText = inCart ? '✓ In Cart' : 'Add to Cart';

  return `
    <div class="product-card">
      <div class="badges">${badgeHtml}</div>
      <button class="wishlist-btn" data-action="toggle-wishlist" title="Add to wishlist">♡</button>
      <div class="product-image" data-action="recent" data-name="${escAttr(product.name)}" data-emoji="${escAttr(product.emoji)}">${product.emoji}</div>
      <div class="product-info">
        <div class="name">${product.name}</div>
        <div class="desc">${product.desc}</div>
        <div class="rating">
          <span class="stars">${stars}</span>
          <span>${product.rating}.0</span>
        </div>
        ${reviewsHtml}
        <div class="price-row">
          <div>
            <span class="price">$${product.price.toFixed(2)}</span>
            <span class="original-price">$${(product.price * 1.42).toFixed(2)}</span>
          </div>
          <button class="${cartClass}" data-action="add-cart" data-index="${index}" data-name="${escAttr(product.name)}" data-emoji="${escAttr(product.emoji)}" data-price="${product.price}">${cartText}</button>
        </div>
      </div>
    </div>
  `;
}

function toggleReviews(btn) {
  const popup = btn.nextElementSibling;
  popup.style.display = popup.style.display === 'none' ? 'block' : 'none';
}

function toggleWishlist(btn) {
  btn.classList.toggle('liked');
  btn.textContent = btn.classList.contains('liked') ? '♥' : '♡';
  showToast(btn.classList.contains('liked') ? '♥ Added to wishlist' : 'Removed from wishlist');
}

// ============ RECENTLY VIEWED ============
function addToRecentlyViewed(name, emoji) {
  recentlyViewed = recentlyViewed.filter(r => r.name !== name);
  recentlyViewed.unshift({ name, emoji });
  if (recentlyViewed.length > 8) recentlyViewed.pop();
}

function renderRecentlyViewed() {
  return `
    <section class="recently-section">
      <h2>Recently Viewed</h2>
      <div class="recently-grid">
        ${recentlyViewed.map(r => `
          <div class="recently-card" data-action="recent" data-name="${escAttr(r.name)}" data-emoji="${escAttr(r.emoji)}">
            <span class="emoji">${r.emoji}</span>
            <span class="name">${r.name}</span>
          </div>
        `).join('')}
      </div>
    </section>
  `;
}

// ============ CART ============
function addToCart(index, name, fullName, emoji, price) {
  const existing = cart.find(c => c.name === name);
  if (existing) {
    existing.qty++;
  } else {
    cart.push({ name, emoji, price, qty: 1 });
  }
  updateCartCount();
  showToast(`✓ ${name} added to cart`);

  // Update button state
  const aisle = AISLES.find(a => a.id === currentAisle);
  if (aisle) {
    const product = aisle.products[index];
    if (product) {
      const btn = document.querySelectorAll('.product-card')[index]?.querySelector('.add-cart-btn');
      if (btn) {
        btn.textContent = '✓ In Cart';
        btn.classList.add('added');
      }
    }
  }
}

function removeFromCart(name) {
  cart = cart.filter(c => c.name !== name);
  updateCartCount();
  renderCart();
}

function updateQty(name, delta) {
  const item = cart.find(c => c.name === name);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) {
    removeFromCart(name);
    return;
  }
  updateCartCount();
  renderCart();
}

function updateCartCount() {
  const total = cart.reduce((s, c) => s + c.qty, 0);
  const el = document.getElementById('cartCount');
  el.textContent = total > 0 ? total : '';
}

function openCart() {
  document.getElementById('cartOverlay').classList.add('open');
  renderCart();
}

function closeCart() {
  document.getElementById('cartOverlay').classList.remove('open');
}


function renderCart() {
  const itemsEl = document.getElementById('cartItems');
  const footerEl = document.getElementById('cartFooter');

  if (cart.length === 0) {
    itemsEl.innerHTML = `
      <div class="cart-empty">
        <span class="emoji">🛒</span>
        <p>Your cart is emptier than your hopes.</p>
        <p style="font-size:.82rem;margin-top:8px">Add something. Nothing will arrive.</p>
      </div>
    `;
    footerEl.innerHTML = '';
    return;
  }

  itemsEl.innerHTML = cart.map(item => `
    <div class="cart-item">
      <div class="cart-item-img">${item.emoji}</div>
      <div class="cart-item-info">
        <div class="name">${item.name}</div>
        <div class="price">$${item.price.toFixed(2)} each</div>
        <div class="cart-item-controls">
          <button class="qty-btn remove" data-action="qty" data-name="${escAttr(item.name)}" data-delta="-1">−</button>
          <span class="qty-display">${item.qty}</span>
          <button class="qty-btn" data-action="qty" data-name="${escAttr(item.name)}" data-delta="1">+</button>
        </div>
      </div>
      <div class="cart-item-total">$${(item.price * item.qty).toFixed(2)}</div>
    </div>
  `).join('');

  const subtotal = cart.reduce((s, c) => s + c.price * c.qty, 0);
  const savings = subtotal * 0.42; // fake 42% off
  const total = subtotal; // checkout is $0 but subtotal shown

  footerEl.innerHTML = `
    <div class="free-shipping-bar"><div class="fill" style="width:100%"></div></div>
    <div class="cart-subtotal"><span>Subtotal</span><span>$${subtotal.toFixed(2)}</span></div>
    <div class="cart-subtotal" style="color:var(--green)"><span>Savings (42% off)</span><span>-$${savings.toFixed(2)}</span></div>
    <div class="cart-total"><span>Total</span><span>$${subtotal.toFixed(2)}</span></div>
    <button class="checkout-btn" data-action="open-checkout">Proceed to Checkout →</button>
    <p style="text-align:center;font-size:.72rem;color:var(--text2);margin-top:8px">🚚 Free shipping on all orders • Estimated delivery: Tuesday next week. Sometime.</p>
  `;
}

// ============ CHECKOUT ============
function openCheckout() {
  closeCart();
  const modal = document.getElementById('checkoutModal');
  const content = document.getElementById('checkoutContent');

  content.innerHTML = `
    <h2>Checkout</h2>
    <p class="subtitle">Almost there. Your imaginary items await.</p>
    <div class="form-group">
      <label>Full Name (make it sound important)</label>
      <input type="text" placeholder="e.g. Sir Ships-A-Lot" id="cf-name">
    </div>
    <div class="form-group">
      <label>Email (we'll send a tracking number to the void)</label>
      <input type="email" placeholder="ceo@imaginarycorp.com" id="cf-email">
    </div>
    <div class="form-group">
      <label>Shipping Address</label>
      <input type="text" placeholder="123 Under Construction Blvd" id="cf-address">
    </div>
    <div class="form-row">
      <div class="form-group">
        <label>City</label>
        <input type="text" placeholder="Nowhere" id="cf-city">
      </div>
      <div class="form-group">
        <label>State/Region</label>
        <input type="text" placeholder="Imagination" id="cf-state">
      </div>
    </div>
    <div class="form-group">
      <label>Special Instructions</label>
      <input type="text" placeholder="Leave at the door. Or the void." id="cf-notes">
    </div>
    <div class="form-group">
      <label>Payment Method</label>
      <select id="cf-payment">
        <option>💳 Imaginary Card (**** 4242)</option>
        <option>💸 Monopoly Money</option>
        <option>🪙 Good Vibes</option>
        <option>🌙 Payment by Dreams</option>
        <option>🔮 Fortune Telling</option>
      </select>
    </div>
    <div class="form-group" style="background:var(--accent-light);padding:12px 16px;border-radius:var(--radius-sm);font-size:.9rem">
      <strong>Order Total: $${cart.reduce((s,c) => s + c.price * c.qty, 0).toFixed(2)}</strong><br>
      <span style="color:var(--text2);font-size:.82rem">You'll pay $0.00 after savings. Free shipping. Forever.</span>
    </div>
    <button class="place-order-btn" data-action="place-order">🎉 Place Order — $0.00</button>
  `;

  modal.classList.add('open');
}

function closeCheckout() {
  document.getElementById('checkoutModal').classList.remove('open');
}

function placeOrder() {
  const name = document.getElementById('cf-name')?.value || 'Valued Customer';
  const orderId = 'DOP-' + Math.random().toString(36).substring(2, 8).toUpperCase();
  const deliveryDays = Math.floor(Math.random() * 14) + 1;
  const deliveryDate = new Date(Date.now() + deliveryDays * 86400000);
  const deliveryStr = deliveryDate.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });

  const content = document.getElementById('checkoutContent');
  content.innerHTML = `
    <div class="confirmation">
      <div class="check-circle">✓</div>
      <h2>Order Confirmed!</h2>
      <div class="order-id">${orderId}</div>
      <div class="delivery">
        📦 Estimated delivery: <strong>${deliveryStr}</strong><br>
        <span style="font-size:.82rem;color:var(--text2)">Or whenever. Maybe. We'll send a tracking number to the void.</span>
      </div>
      <div class="tracking">
        <p style="font-size:.85rem;font-weight:600">Order Status</p>
        <div class="tracking-bar"><div class="tracking-fill" id="trackFill"></div></div>
        <div class="tracking-steps">
          <span>Ordered</span>
          <span>Processing</span>
          <span>Shipping</span>
          <span>Delivered</span>
        </div>
      </div>
      <p style="color:var(--text2);font-size:.85rem;margin-top:16px">
        📧 A tracking email has been sent to the void.<br>
        Track your order at <strong>noop.dopamine.shop</strong><br>
        Customer support: <em>we'll get back to you eventually</em>
      </p>
      <button class="continue-btn" data-action="finish-order">Continue Shopping →</button>
    </div>
  `;

  // Animate tracking bar
  setTimeout(() => {
    const fill = document.getElementById('trackFill');
    if (fill) fill.style.width = '15%';
  }, 100);

  // Confetti!
  spawnConfetti();

  // Clear cart
  cart = [];
  updateCartCount();
}

function finishOrder() {
  closeCheckout();
  goHome();
}

// ============ CONFETTI ============
function spawnConfetti() {
  const colors = ['#6366f1','#8b5cf6','#f59e0b','#10b981','#ef4444','#ec4899','#06b6d4'];
  for (let i = 0; i < 60; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = Math.random() * 100 + 'vw';
    piece.style.background = colors[Math.floor(Math.random() * colors.length)];
    piece.style.width = (Math.random() * 8 + 4) + 'px';
    piece.style.height = (Math.random() * 8 + 4) + 'px';
    piece.style.borderRadius = Math.random() > 0.5 ? '50%' : '2px';
    piece.style.animationDuration = (Math.random() * 2 + 2) + 's';
    piece.style.animationDelay = (Math.random() * 1) + 's';
    document.body.appendChild(piece);
    setTimeout(() => piece.remove(), 5000);
  }
}

// ============ TOAST ============
function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2500);
}


// ============ DELEGATED EVENTS (CSP-safe: no inline handler attributes) ============
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  if (a === 'home') goHome();
  else if (a === 'open-aisle') openAisle(el.dataset.aisle);
  else if (a === 'open-cart') openCart();
  else if (a === 'close-cart') closeCart();
  else if (a === 'close-checkout') closeCheckout();
  else if (a === 'toggle-reviews') toggleReviews(el);
  else if (a === 'toggle-wishlist') toggleWishlist(el);
  else if (a === 'recent') addToRecentlyViewed(el.dataset.name || '', el.dataset.emoji || '');
  else if (a === 'add-cart') {
    const name = el.dataset.name || '';
    addToCart(parseInt(el.dataset.index, 10), name, name, el.dataset.emoji || '', parseFloat(el.dataset.price));
  }
  else if (a === 'qty') updateQty(el.dataset.name, parseInt(el.dataset.delta, 10) || 0);
  else if (a === 'open-checkout') openCheckout();
  else if (a === 'place-order') placeOrder();
  else if (a === 'finish-order') finishOrder();
});

// Cart overlay closes only on backdrop clicks, not sidebar clicks. The old
// page had an inline closeCartOutside(event) attribute; with delegation,
// currentTarget is the overlay itself, so the target check keeps the
// sidebar-click behavior identical.
document.getElementById('cartOverlay').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closeCart();
});

// ============ START ============
init();
