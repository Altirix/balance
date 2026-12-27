/*
 * Data for `readable.ts`: the words a receipt's shorthand can stand for. Singular, lower case. A
 * shorthand that fits two words gives no name, so a rare word that clashes with a common one is
 * best left out.
 */

const list = (text: string) => text.trim().split(/\s+/);

/** What people buy, and how it is described. */
export const ITEM_WORDS: ReadonlySet<string> = new Set(
  list(`
    americano apple apricot asparagus aubergine avocado bacon bag bagel baguette baked banana
    bar barbecue basil basmati battered bean beef beer beetroot berry biscuit black bleach blue
    blueberry boneless bottle bowl box bread breaded breakfast breast brie british broccoli
    brown brownie bun burger butter butternut cabbage cake can candle cappuccino carrot carton
    cashew cauliflower celery cereal cheddar cheese cherry chicken chickpea chilli chip
    chocolate chopped chorizo chunk ciabatta cider cinnamon classic clementine club cocktail
    coconut cod coffee coleslaw conditioner cooked cookie coriander corn cottage cotton cracker
    cranberry cream crisp croissant crumpet cucumber curry custard dark decaf deodorant
    detergent diced diet dishwasher dog double doughnut dried drink drumstick duck egg espresso
    extra falafel feta fig fillet finger fish flour foil food free fresh fried frozen fruit
    garlic gin ginger gluten gnocchi granola grape grapefruit gravy greek green grilled ground
    halloumi ham handwash hazelnut herb honey houmous hummus ice instant italian jacket jalapeno
    jam juice jumbo kale ketchup kidney kitchen kiwi lager lamb large lasagne latte lean leek
    leg lemon lemonade lentil lettuce light lime linguine liquid loaf loin lunch macaroni
    mackerel mango margarine margherita marmalade mature mayonnaise meat meatball medium melon
    mild milk mince minced mineral mini mint mixed mocha mozzarella muesli muffin mushroom
    mustard naan nappy natural noodle nut oat oil olive onion orange oregano organic original
    pack pan pancake paprika parmesan parsley parsnip passata pasta pastry pea peach peanut pear
    penne pepper pepperoni pesto pie pineapple pitta pizza plain plum popcorn pork porridge
    potato pouch powder prawn premium protein pudding quinoa raisin range raspberry red reduced
    refill rib rice ripe roast rocket roll rosemary salad salami salmon salt salted sandwich
    sardine sauce sausage scone seabass seed seedless semi serrano shampoo shortbread shower
    skimmed skinless sliced small smoked smoothie soap soup sourdough soy spaghetti sparkling
    spice spicy spinach sponge spread spring squash steak still stock strawberry strong style
    sugar sultana sunflower sweet sweetcorn tart tea teabag thick thigh thin tikka tin tissue
    toast tofu toilet tomato tonic toothpaste tortilla towel traditional tray tuna turkey
    unsalted unsmoked vanilla vegetable vinegar vodka waffle walnut washing water watermelon
    wedge whipping whisky white whole wholemeal wine wing wrap yellow yogurt
  `),
);

/** Joining words, kept in lower case. */
export const SMALL_WORDS: ReadonlySet<string> = new Set(list('and or of in with for the no to'));

/** Shops and makers that a receipt prints in full. */
export const BRAND_WORDS: ReadonlySet<string> = new Set(
  list(`
    aldi alpro asda birds cadbury colgate coke costco dove fairy fanta heinz hellmanns hovis kellogg
    kelloggs kirkland lidl lurpak mccain morrisons mcvities nescafe nestle ocado oatly pepsi persil
    philadelphia pringles quorn robinsons sainsburys tesco tropicana twinings waitrose walkers
    warburtons yeo
  `),
);

/** Shorthand too short to work out, but always meant the same. */
export const FIXED_SHORTHAND: ReadonlyMap<string, string> = new Map([
  ['avo', 'avocado'],
  ['bbq', 'barbecue'],
  ['bns', 'beans'],
  ['chick', 'chicken'],
  ['choc', 'chocolate'],
  ['cke', 'cake'],
  ['mayo', 'mayonnaise'],
  ['org', 'organic'],
  ['pep', 'pepper'],
  ['piz', 'pizza'],
  ['pot', 'potato'],
  ['ppr', 'pepper'],
  ['prk', 'pork'],
  ['rng', 'range'],
  ['skd', 'skimmed'],
  ['skm', 'skimmed'],
  ['ssg', 'sausage'],
  ['swt', 'sweet'],
  ['tom', 'tomato'],
  ['veg', 'vegetable'],
  ['yog', 'yogurt'],
]);
