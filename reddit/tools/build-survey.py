#!/usr/bin/env python3
"""Build src/shared/survey.ts from ProtoQA's crowdsourced questions (CC BY 4.0, github.com/iesl/protoqa-data,
data/dev/dev.crowdsourced.jsonl: ~100 US crowdworkers per question, answers clustered by the researchers).

Kept: family-friendly questions with 5+ answer groups. Each group gets a short display label written to match the
answers inside it; its count is exactly the researchers' count. Groups with a single answer are dropped (too thin
to be a fair target), as are the small groups past the labelled ones. Every raw answer in a group, plus the words of its label, becomes an alias for matching guesses.
Usage: python3 tools/build-survey.py <path to dev.crowdsourced.jsonl>"""
import json, re, sys, unicodedata

# question id → (question as shown, {cluster index: label})  — wording kept to the original meaning
KEEP = {
 'r1q2':  ("Name a reason you might get called to your kid's school.", {0:'Misbehaving',1:'A fight',2:'Sick or hurt',3:'Bad grades',4:'Skipping class',5:'Good grades'}),
 'r1q5':  ("Name something people do before they leave the house for work.", {0:'Shower',1:'Breakfast',2:'Get dressed',3:'Grab keys',4:'Brush hair',5:'Say goodbye'}),
 'r1q6':  ("You bought milk, eggs, sugar and cream. Name what you're probably making.", {0:'Cake',1:'Pie',2:'Dessert',3:'Pancakes'}),
 'r1q7':  ("Name a vegetable that's about as big as your head.", {0:'Pumpkin',1:'Cabbage',2:'Watermelon',3:'Cucumber'}),
 'r1q8':  ("Name a luxury people give up while traveling.", {0:'Own bed',1:'Car',2:'TV',3:'Own bathroom',4:'Hotel room',5:'Clothes',6:'Comfort',7:'Home food'}),
 'r1q9':  ("Name a sport that needs a lot of equipment.", {0:'Football',1:'Hockey',2:'Soccer',3:'Baseball',4:'Golf',5:'Racing',6:'Basketball',7:'Fencing'}),
 'r1q10': ("Name something people turn their garage into.", {0:'Game room',1:'Shop',2:'Workshop',3:'Bar',4:'Bedroom',5:'Storage'}),
 'r1q11': ("Name something that keeps children safe.", {0:'Seat belt',1:'Parents',2:'Police',3:'Crib',4:'Locks',5:'Rules',6:'Clothes',7:'Vaccines'}),
 'r1q14': ("Name something that gets caught in your hair.", {0:'Gum',1:'Comb',2:'Clips',3:'Lice',4:'Dust',5:'Leaves',6:'Dandruff'}),
 'r1q16': ("Name office equipment you'd find at work but not at home.", {0:'Printer',1:'Desk',2:'Computer',3:'Stapler',4:'Pens',5:'Shredder',6:'Typewriter'}),
 'r1q17': ("Name something an athlete would NOT keep in her fridge.", {0:'Junk food',1:'Shoes',2:'Soda',3:'Trophies'}),
 'r1q20': ("Name something stores give away free to attract customers.", {0:'Food',1:'Samples',2:'Coupons',3:'Drinks',4:'Flyers',5:'Perfume',6:'Bags'}),
 'r2q3':  ("Name a popular dish made with cheese.", {0:'Pizza',1:'Mac and cheese',2:'Cheeseburger',3:'Cheesecake',4:'Lasagna',5:'Fondue',6:'Cachapa',7:'Nachos'}),
 'r2q4':  ("Name a reason someone would wear gloves.", {0:'Cold',1:'Cleaning',2:'Surgery',3:'Protection',4:'Work',5:'Boxing',6:'Dirt',7:'Hygiene'}),
 'r2q5':  ("Name a sign that two people are friends.", {0:'Hugs',1:'Trust',2:'Always together',3:'Talk a lot',4:'Jokes',5:'Calls',6:'Greetings',7:'Support'}),
 'r2q6':  ("Name something around the house that's often replaced.", {0:'Light bulbs',1:'Toilet paper',2:'Broom',3:'Food',4:'Furniture',5:'Curtains',6:'Electronics',7:'Plants'}),
 'r2q7':  ("Name something parents tell their kids not to do.", {0:'Misbehave',1:'Smoke',2:'Fight',3:'Steal',4:'Run',5:'Lie',6:'Swear',7:'Talk to strangers'}),
 'r2q8':  ("Name a job where you have to be awake at night.", {0:'Security guard',1:'Doctor',2:'Bartender',3:'Police',4:'Fast food'}),
 'r2q12': ("Name something you'd buy for a house but not for an apartment.", {0:'Garden',1:'Pool',2:'Fireplace',3:'Garage',4:'Dog',5:'Trampoline',6:'Grill',7:'Land'}),
 'r2q14': ("Instead of college, name something a person might do after high school.", {0:'Work',1:'Sports',2:'Courses',3:'Sleep',4:'Travel',5:'Study',6:'Military'}),
 'r2q15': ("Name something people remember for a long time, even when they're old.", {0:'First love',1:'Family',2:'Names',3:'Childhood',4:'Birthdays',5:'Trips',6:'Bad experiences',7:'Youth'}),
 'r2q19': ("Name something that jumps.", {0:'Kangaroo',1:'Frog',2:'Rabbit',3:'Grasshopper',4:'Fence',5:'Trampoline',6:'Basketball',7:'Car battery'}),
 'r2q20': ("Name something on the same store aisle as cereal.", {0:'Cookies',1:'Milk',2:'Oats',3:'Bread',4:'Nuts',5:'Chocolate',6:'Protein bars'}),
 'r2q21': ("Name something you need to make a pizza.", {0:'Cheese',1:'Flour',2:'Tomato sauce',3:'Pepperoni'}),
 'r2q23': ("Name a word every coach yells at a high school football game.", {0:'Go',1:'Run',2:"Let's go",3:'Come on',4:'Defense',5:'Pass',6:'Touchdown',7:'Referee'}),
 'r2q25': ("Name a reason someone might prefer a cat over a dog.", {0:'Quiet',1:'Clean',2:'Small',3:'Cute',4:'Allergies',5:'Mice',6:'Independent',7:'No walks'}),
 'r2q27': ("Name something people do while the dentist checks them.", {0:'Open mouth',1:'Close eyes',2:'Think',3:'Talk',4:'Get nervous',5:'Phone',6:'Wait',7:'Stare at ceiling'}),
 'r2q30': ("Name a reason you might pull over to the side of the road.", {0:'Car trouble',1:'Phone call',2:'Accident',3:'Bathroom',4:'Police',5:'Emergency',6:'Animal',7:'Sleepy'}),
 'r2q31': ("Besides birds, name a pet people keep in a cage.", {0:'Hamster',1:'Monkey',2:'Rabbit',3:'Snake',4:'Parrot',5:'Mouse',6:'Big cat',7:'Dog'}),
 'r2q35': ("Name a powerful, influential job that's not in government.", {0:'CEO',1:'Lawyer',2:'Celebrity',3:'Police',4:'Doctor',5:'Engineer',6:'Manager',7:'Pope'}),
 'r2q38': ("Name something people buy that lasts a long time.", {0:'Electronics',1:'House',2:'Food',3:'Car',4:'Clothes',5:'Fridge',6:'Kitchen',7:'Toiletries'}),
 'r2q40': ("Name something scary that people stop fearing as they grow up.", {0:'The dark',1:'Ghosts',2:'Death',3:'Clowns',4:'Monsters',5:'Boogeyman',6:'Spiders'}),
 'r2q42': ("Name something that would make someone change their return flight.", {0:'Emergency',1:'Weather',2:'Illness',3:'Forgot something',4:'Delay',5:'Work',6:'Money'}),
 'r2q46': ("Name a reason to give a waiter a good tip.", {0:'Good service',1:'Attentive',2:'Kindness',3:'Friendly',4:'Fast service',5:'Looks',6:'Courtesy',7:'Good deal'}),
 'r2q47': ("Name something you might break on purpose.", {0:'Glass',1:'Paper',2:'Eggs',3:'Pencil',4:'Vase',5:'Cookie',6:'Mirror',7:'Phone'}),
 'r2q49': ("Name a place you might have a long chat with someone who works there.", {0:'Bar',1:'Doctor',2:'Bank',3:'Park',4:'Office',5:'Store',6:'Cinema'}),
}
DAILY_TAIL = '''
/** The daily puzzles, in the order they run: the most fun first. Questions not listed run after these. */
const DAILY_ORDER = ['r2q19', 'r2q27', 'r2q23', 'r2q47', 'r1q14', 'r2q25', 'r2q31', 'r1q8', 'r2q40', 'r2q3', 'r2q46', 'r1q20', 'r2q12', 'r2q7'];
export const DAILY: Prompt[] = SURVEY.filter(isDailyWorthy).sort((a, b) => {
  const ia = DAILY_ORDER.indexOf(a.id!), ib = DAILY_ORDER.indexOf(b.id!);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
});
'''
STOP = set('a an the to of for and or with in on at by my your his her their our its be is are was were it this that they them he she we you i not do does did have has get got go take make from into out up as so very more most some any all one'.split())

def norm(s):
    s = unicodedata.normalize('NFKD', s.lower())
    s = ''.join(ch for ch in s if not unicodedata.combining(ch))
    return re.sub(r'[^a-z0-9]+', '', s)

def words(s):
    return [w for w in re.findall(r"[a-z0-9']+", s.lower()) if len(w) >= 4 and w not in STOP]

out = []
for line in open(sys.argv[1]):
    d = json.loads(line); qid = d['metadata']['id']
    if qid not in KEEP: continue
    q, labels = KEEP[qid]
    raw = d['answers']['raw']; n = sum(raw.values())
    groups = sorted(d['answers']['clusters'].items(), key=lambda kv: -kv[1]['count'])
    opts = []
    word_owner = {}
    for i, (cid, c) in enumerate(groups):
        for a in c['answers']:
            for w in words(a): word_owner.setdefault(w, set()).add(i)
    for i, (cid, c) in enumerate(groups):
        if c['count'] < 2: continue
        if i not in labels: continue  # small groups past the hand-labelled ones (rank 9+) are left out
        label = labels[i]; k = norm(label)
        # whole survey answers (with a leading "a", "the", "their"… dropped too) and the words of the label —
        # never single words cut out of longer answers ("they left the breakfast" must not match "breakfast")
        al = {norm(a) for a in c['answers']} | {norm(re.sub(r"^(a|an|the|to|your|their|his|her|my|for|get|take|have)\s+", '', a.strip().lower())) for a in c['answers']}
        al |= {norm(w) for w in words(label) if word_owner.get(w, {i}) == {i}}
        al.discard(k); al.discard('')
        opts.append({'l': label, 'k': k, 'w': c['count'], 'a': sorted(al)})
    keys = [o['k'] for o in opts]
    assert len(set(keys)) == len(keys), (qid, keys)
    # an alias claimed by two groups is ambiguous: drop it from both
    seen = {}
    for o in opts:
        for a in o['a']: seen[a] = seen.get(a, 0) + 1
    for o in opts: o['a'] = [a for a in o['a'] if seen[a] == 1 and a not in keys]
    out.append({'id': qid, 'q': q, 'n': n, 'o': opts})

missing = set(KEEP) - {o['id'] for o in out}
assert not missing, missing
with open('src/shared/survey.ts', 'w') as f:
    f.write('// Generated by tools/build-survey.py — do not edit by hand.\n')
    f.write('// Questions and answer counts from ProtoQA (Boratko et al., 2020), crowdsourced set: about 100 US English speakers\n')
    f.write('// answered each question in 2018–19 and the researchers grouped the answers. CC BY 4.0,\n')
    f.write('// https://github.com/iesl/protoqa-data. Questions are lightly reworded; answer groups carry short labels; counts unchanged.\n')
    f.write("import { isDailyWorthy, type Prompt } from './chorus';\n\n")
    f.write('export const SURVEY: Prompt[] = [\n')
    for o in out:
        f.write('  ' + json.dumps({'id': o['id'], 'q': o['q'], 'n': o['n'], 'src': 'survey', 'o': o['o']}, ensure_ascii=False) + ',\n')
    f.write('];\n')
    f.write(DAILY_TAIL)
print(len(out), 'questions')
for o in out: print(o['id'], o['n'], [(x['l'], x['w']) for x in o['o']][:6])
