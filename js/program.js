/* Lexie – 3-phase strength program (2 days/week).
 * Edit this file to change exercises, sets, reps or notes.
 *
 * Exercise fields:
 *   id       unique key (used for history – keep stable once logging starts)
 *   sets, reps   prescription (reps = seconds for measure 'sec', metres for 'm')
 *   measure  'reps' | 'sec' | 'm' | 'min'
 *   loaded   true if a weight is logged (and suggested)
 *   cls      'main_lower' | 'main_upper' | 'acc' | 'mobility'  (progression rules)
 *   equip    'barbell' | 'trapbar' | 'db' | 'kb' | 'cable' | 'machine' | 'plate' | 'none'
 *   perSide  true if reps are per leg / per side
 *   seedFrom [[exerciseId, ratio], ...] – first-session estimate from an earlier lift
 *   video    optional YouTube URL; otherwise the app links a YouTube search for the exercise
 */
var PROGRAM = (function () {
  function ex(id, name, sets, reps, o) {
    var base = { id: id, name: name, sets: sets, reps: reps, measure: 'reps', loaded: true,
      cls: 'acc', equip: 'db', perSide: false, note: '', seedFrom: null };
    for (var k in o) base[k] = o[k];
    return base;
  }
  var ARM_OUT = 'Press with the arm out to the side, not close to the body.';
  var DB = 'Dumbbell weights are per hand.';

  var WARMUPS = {
    kb_halo: { name: 'KB Halos', rx: '2×10' },
    db_er90: { name: 'DB Supported External Rotation at 90°', rx: '2×10/side' },
    thread_needle: { name: 'Thread the Needle', rx: '2×10/side' },
    face_pull: { name: 'Face Pull', rx: '2×10' },
    sl_er: { name: 'Side-lying DB External Rotation', rx: '2×10/side' },
    band_pull_apart: { name: 'Band Pull-Apart', rx: '2×10' },
    scap_pushup: { name: 'Scap Push-up', rx: '2×10' },
    wall_slide: { name: 'Wall Slide with lift-off', rx: '2×10' },
    glute_bridge: { name: 'Glute Bridge', rx: '2×10' },
    hip_90_90: { name: '90/90 Hip Switch', rx: '2×10' },
    cossack: { name: 'Cossack Squat', rx: '2×10' },
    worlds_greatest: { name: "World's Greatest Stretch", rx: '2×10' },
    lateral_band_walk: { name: 'Lateral Band Walk', rx: '2×10/side' },
    goblet_pry: { name: 'Goblet Squat Pry', rx: '2×10' },
    bw_good_morning: { name: 'Bodyweight Good Morning', rx: '2×10' }
  };

  // Day 1 = squat / bench / vertical pull.  Day 2 = hinge / row / overhead.
  var WARMUP_POOLS = {
    1: { shoulder: ['kb_halo', 'db_er90', 'thread_needle', 'face_pull', 'sl_er', 'band_pull_apart', 'scap_pushup', 'wall_slide'],
         lower: ['goblet_pry', 'cossack', 'hip_90_90', 'glute_bridge'],
         pick: { shoulder: 2, lower: 1 } },
    2: { shoulder: ['kb_halo', 'db_er90', 'thread_needle', 'face_pull', 'sl_er', 'wall_slide'],
         lower: ['glute_bridge', 'worlds_greatest', 'bw_good_morning', 'lateral_band_walk', 'hip_90_90'],
         pick: { shoulder: 1, lower: 2 } }
  };

  var CIRCUITS = {
    p2d1: { id: 'p2d1_emom', type: 'emom', title: '12-min EMOM', minutes: 12,
      stations: [
        { name: 'DB Thrusters', rx: '15', load: 'Thruster DB (per hand)' },
        { name: 'Single-arm OH Walking Lunge', rx: '8/leg', load: 'Lunge DB' },
        { name: 'Skipping (jump rope)', rx: '50' },
        { name: 'Plank', rx: '30s' }
      ] },
    p2d2: { id: 'p2d2_amrap', type: 'amrap', title: '8-min AMRAP ladder', minutes: 8,
      start: 3, step: 3,
      movements: ['KB Swing', 'Wall Ball', 'Box Jump / Step-up'],
      loads: ['KB', 'Wall ball'],
      note: 'Round 1 = 3 reps of each, round 2 = 6, round 3 = 9, then keep adding 3.' },
    p3d1: { id: 'p3d1_fortime', type: 'fortime', title: 'Skip + Farmers Carry ladder – for time',
      loads: ['Farmers carry (per hand)'],
      steps: [
        '10 skips', '1 return lap farmers carry',
        '20 skips', '2 laps', '30 skips', '3 laps', '40 skips', '4 laps',
        '30 skips', '3 laps', '20 skips', '2 laps', '10 skips', '1 lap'
      ] },
    p3d2: { id: 'p3d2_row', type: 'intervals', title: 'Row intervals – rest = time taken',
      unit: 'm', pieces: [150, 300, 500, 300, 150] }
  };

  var PHASES = [
    { id: 0, name: 'Foundation', short: 'F', weeks: 2, deloadWeeks: [], scheme: '2 sets',
      days: {
        1: [
          { label: 'Main 1', type: 'single', items: [ex('db_bench', 'DB Bench Press', 2, 8, { cls: 'main_upper', note: DB })] },
          { label: 'Main 2', type: 'single', items: [ex('leg_press', 'Leg Press', 2, 8, { cls: 'main_lower', equip: 'plate' })] },
          { label: 'Main 3', type: 'single', items: [ex('lat_pulldown', 'Lat Pulldown', 2, 8, { cls: 'main_upper', equip: 'cable' })] },
          { label: 'Accessory 1', type: 'single', items: [ex('db_lat_raise', 'DB Lateral Raise', 2, 10)] },
          { label: 'Accessory 2', type: 'single', items: [ex('step_up', 'DB Step-up', 2, 10, { perSide: true, note: DB })] },
          { label: 'Cardio', type: 'single', items: [ex('cycle', 'Bike', 1, 20, { measure: 'min', loaded: false, equip: 'none', note: 'Keep heart rate between 110 and 130 bpm.' })] }
        ],
        2: [
          { label: 'Main 1', type: 'single', items: [ex('reverse_row', 'Barbell Reverse-grip Row', 2, 10, { cls: 'main_upper', equip: 'barbell' })] },
          { label: 'Main 2', type: 'single', items: [ex('db_shoulder_press', 'DB Shoulder Press', 2, 10, { cls: 'main_upper', note: DB })] },
          { label: 'Main 3', type: 'single', items: [ex('walking_lunge_f', 'Walking Lunge', 2, 10, { perSide: true, note: DB })] },
          { label: 'Accessory 1', type: 'single', items: [ex('sa_db_row', 'Single-arm DB Row', 2, 10, { perSide: true })] },
          { label: 'Accessory 2', type: 'single', items: [ex('calf_raise', 'Calf Raise', 2, 15, { equip: 'machine' })] },
          { label: 'Cardio', type: 'single', items: [ex('cycle', 'Bike', 1, 20, { measure: 'min', loaded: false, equip: 'none', note: 'Keep heart rate between 110 and 130 bpm.' })] }
        ]
      } },
    { id: 1, name: 'Base', weeks: 6, deloadWeeks: [6], scheme: '4×8',
      days: {
        1: [
          { label: 'Main 1', type: 'single', items: [ex('back_squat', 'Back Squat', 4, 8, { cls: 'main_lower', equip: 'barbell' })] },
          { label: 'Main 2', type: 'single', items: [ex('bench_press', 'Bench Press', 4, 8, { cls: 'main_upper', equip: 'barbell', seedFrom: [['db_bench', 2.4]] })] },
          { label: 'Main 3', type: 'single', items: [ex('lat_pulldown', 'Lat Pulldown', 4, 8, { cls: 'main_upper', equip: 'cable' })] },
          { label: 'Superset A', type: 'superset', station: 'Reverse fly machine – back foot rests on the machine for the split squats.', items: [
            ex('db_bulgarian', 'DB Bulgarian Split Squat', 3, 8, { perSide: true, note: DB, seedFrom: [['step_up', 0.8]] }),
            ex('machine_rev_fly', 'Machine Reverse Fly', 3, 12, { equip: 'machine' })] },
          { label: 'Superset B', type: 'superset', station: 'Bench with the med ball beside it.', items: [
            ex('sa_db_ohp_medball', 'Single-arm DB Overhead Press (seated on med ball)', 3, 8, { perSide: true, note: ARM_OUT }),
            ex('db_pullover', 'DB Pullover (loaded)', 3, 10)] },
          { label: 'Core', type: 'core', station: 'Cable column, then the floor beside it.', items: [
            ex('pallof_hold', 'Pallof Hold', 3, 20, { measure: 'sec', perSide: true, equip: 'cable' }),
            ex('plank_walkout', 'Plank Walkout', 3, 6, { loaded: false, equip: 'none' })] }
        ],
        2: [
          { label: 'Main 1', type: 'single', items: [ex('rdl', 'RDL', 4, 8, { cls: 'main_lower', equip: 'barbell' })] },
          { label: 'Main 2', type: 'single', items: [ex('bb_row', 'BB Bent-Over Row', 4, 6, { cls: 'main_upper', equip: 'barbell', seedFrom: [['reverse_row', 1.0]] })] },
          { label: 'Main 3', type: 'single', items: [ex('seated_db_press', 'Seated DB Shoulder Press', 4, 8, { cls: 'main_upper', note: DB, seedFrom: [['db_shoulder_press', 1.0]] })] },
          { label: 'Superset A', type: 'superset', station: 'Hamstring curl machine with DBs beside it.', items: [
            ex('ham_curl', 'Hamstring Curl', 3, 10, { equip: 'machine' }),
            ex('db_lat_raise', 'DB Lateral Raise', 3, 12)] },
          { label: 'Superset B', type: 'superset', station: 'One cable column – change the pulley height.', items: [
            ex('cable_lat_row', 'Cable Lat Row', 3, 10, { equip: 'cable' }),
            ex('tricep_pushdown', 'Tricep Pushdown', 3, 12, { equip: 'cable' })] },
          { label: 'Core', type: 'core', station: 'Cable column, then the floor beside it.', items: [
            ex('sword_draw', 'Cable Sword Draw', 3, 8, { perSide: true, equip: 'cable' }),
            ex('side_plank', 'Side Plank', 3, 30, { measure: 'sec', perSide: true, loaded: false, equip: 'none' })] }
        ]
      } },
    { id: 2, name: 'Strength', weeks: 4, deloadWeeks: [4], scheme: '5×5',
      days: {
        1: [
          { label: 'Main 1', type: 'single', items: [ex('box_squat', 'Box Squat', 5, 5, { cls: 'main_lower', equip: 'barbell', seedFrom: [['back_squat', 0.95]] })] },
          { label: 'Main 2', type: 'single', items: [ex('incline_db_press', 'Incline DB Press', 5, 5, { cls: 'main_upper', note: DB, seedFrom: [['bench_press', 0.38]] })] },
          { label: 'Main 3', type: 'superset', station: 'Dip / pull-up tower.', items: [
            ex('pullup', 'Pull-up (band-assisted or bodyweight)', 5, 5, { loaded: false, equip: 'none' }),
            ex('dip', 'Dip', 5, 5, { loaded: false, equip: 'none', note: 'Stop around upper arm parallel to the floor.' })] },
          { label: 'Superset A', type: 'superset', station: 'Incline bench set up at the end of the lunge lane.', items: [
            ex('walking_lunge', 'Walking DB Lunge', 3, 6, { perSide: true, note: DB, seedFrom: [['walking_lunge_f', 1.0]] }),
            ex('db_rev_fly', 'DB Reverse Fly (chest-supported)', 3, 10)] },
          { label: 'Superset B', type: 'superset', station: 'One flat bench – press standing beside it, bench supports the Copenhagen.', items: [
            ex('bu_kb_press', 'Bottoms-up KB Press', 3, 6, { perSide: true, equip: 'kb', note: ARM_OUT }),
            ex('copenhagen', 'Copenhagen Plank', 3, 20, { measure: 'sec', perSide: true, loaded: false, equip: 'none' })] },
          { label: 'Core', type: 'core', station: 'Cable column, then the floor.', items: [
            ex('pallof_rotation', 'Pallof Rotation', 3, 8, { perSide: true, equip: 'cable' }),
            ex('dead_bug', 'Dead Bug', 3, 8, { perSide: true, loaded: false, equip: 'none' })] },
          { label: 'Circuit', type: 'circuit', circuit: CIRCUITS.p2d1 }
        ],
        2: [
          { label: 'Main 1', type: 'single', items: [ex('deadlift', 'Deadlift', 5, 5, { cls: 'main_lower', equip: 'barbell', seedFrom: [['rdl', 1.2]] })] },
          { label: 'Main 2', type: 'single', items: [ex('db_row', 'DB Bent-Over Row', 5, 5, { cls: 'main_upper', note: DB, seedFrom: [['bb_row', 0.4]] })] },
          { label: 'Main 3', type: 'single', items: [ex('standing_press', 'Standing Shoulder Press', 5, 5, { cls: 'main_upper', equip: 'barbell', seedFrom: [['seated_db_press', 1.6]] })] },
          { label: 'Superset A', type: 'superset', station: 'Dumbbells + a bench.', items: [
            ex('sl_rdl', 'Single-leg RDL (DB)', 3, 8, { perSide: true }),
            ex('db_pullover_mob', 'DB Pullover – mobility', 3, 8, { cls: 'mobility', note: 'Light and slow: ribs down, brace, long stretch overhead.' })] },
          { label: 'Superset B', type: 'superset', station: 'Dual cable column.', items: [
            ex('kayak_row', 'Kayak Row', 3, 10, { equip: 'cable' }),
            ex('cable_chest_fly', 'Cable Chest Fly', 3, 12, { equip: 'cable' })] },
          { label: 'Core', type: 'core', station: 'Cable column, then the floor.', items: [
            ex('hk_cable_chop', 'Half-kneeling Cable Chop', 3, 8, { perSide: true, equip: 'cable' }),
            ex('hollow_hold', 'Hollow Hold', 3, 20, { measure: 'sec', loaded: false, equip: 'none' })] },
          { label: 'Circuit', type: 'circuit', circuit: CIRCUITS.p2d2 }
        ]
      } },
    { id: 3, name: 'Strength / Power', weeks: 3, deloadWeeks: [], scheme: '4×3',
      days: {
        1: [
          { label: 'Main 1', type: 'single', items: [ex('front_squat', 'Front Squat', 4, 3, { cls: 'main_lower', equip: 'barbell', seedFrom: [['box_squat', 0.82], ['back_squat', 0.8]] })] },
          { label: 'Main 2', type: 'single', items: [ex('incline_bb', 'Incline Barbell Press', 4, 3, { cls: 'main_upper', equip: 'barbell', seedFrom: [['bench_press', 0.85], ['incline_db_press', 2.2]] })] },
          { label: 'Main 3', type: 'single', items: [ex('weighted_pullup', 'Weighted Pull-up', 4, 3, { cls: 'main_upper', equip: 'plate', note: 'Log the added weight only.' })] },
          { label: 'Main 4', type: 'single', items: [ex('weighted_dip', 'Weighted Dip', 4, 3, { cls: 'main_upper', equip: 'plate', note: 'Log the added weight only. Stop around upper arm parallel to the floor.' })] },
          { label: 'Superset B', type: 'superset', station: 'Leg extension machine – kneel on the floor beside it for the press.', items: [
            ex('leg_ext', 'Leg Extension', 3, 8, { equip: 'machine' }),
            ex('hk_bu_kb_press', 'Half-kneeling Bottoms-up KB Press', 3, 5, { perSide: true, equip: 'kb', note: ARM_OUT })] },
          { label: 'Core', type: 'core', station: 'Cable column, then the carry lane.', items: [
            ex('cable_lift', 'Low-to-high Cable Lift', 3, 6, { perSide: true, equip: 'cable' }),
            ex('suitcase_carry', 'Suitcase Carry', 3, 20, { measure: 'm', perSide: true })] },
          { label: 'Circuit', type: 'circuit', circuit: CIRCUITS.p3d1 }
        ],
        2: [
          { label: 'Main 1', type: 'single', items: [ex('trap_bar_dl', 'Trap Bar Deadlift (fast)', 4, 3, { cls: 'main_lower', equip: 'trapbar', note: 'Every rep moved fast – stop the set if speed drops off.', seedFrom: [['deadlift', 0.95], ['rdl', 1.15]] })] },
          { label: 'Main 2', type: 'single', items: [ex('pendlay_row', 'Pendlay Row', 4, 3, { cls: 'main_upper', equip: 'barbell', seedFrom: [['bb_row', 1.0]] })] },
          { label: 'Main 3', type: 'single', items: [ex('push_press', 'Push Press', 4, 3, { cls: 'main_upper', equip: 'barbell', seedFrom: [['standing_press', 1.2]] })] },
          { label: 'Superset A', type: 'superset', station: 'One bench – heels under it for Nordics, then set to incline.', items: [
            ex('nordic', 'Nordic Curl (assisted)', 3, 4, { loaded: false, equip: 'none' }),
            ex('incline_t_raise', 'Incline Prone T-Raise', 3, 10)] },
          { label: 'Superset B', type: 'superset', station: 'One cable column.', items: [
            ex('straight_arm_pulldown', 'Straight-arm Cable Pulldown', 3, 10, { equip: 'cable' }),
            ex('leanaway_cable_lat', 'Lean-away Cable Lateral Raise', 3, 10, { perSide: true, equip: 'cable' })] },
          { label: 'Core', type: 'core', station: 'Landmine, with the ab wheel beside it.', items: [
            ex('landmine_rotation', 'Landmine Rotation', 3, 6, { perSide: true, equip: 'plate' }),
            ex('ab_wheel', 'Ab Wheel Rollout', 3, 6, { loaded: false, equip: 'none' })] },
          { label: 'Circuit', type: 'circuit', circuit: CIRCUITS.p3d2 }
        ]
      } }
  ];

  function allExercises() {
    var out = {};
    PHASES.forEach(function (p) {
      [1, 2].forEach(function (d) {
        p.days[d].forEach(function (b) { (b.items || []).forEach(function (e) { out[e.id] = e; }); });
      });
    });
    return out;
  }

  PHASES.forEach(function (p) { if (!p.short) p.short = 'P' + p.id; p.title = p.id === 0 ? p.name : 'Phase ' + p.id + ' – ' + p.name; });
  return { PHASES: PHASES, WARMUPS: WARMUPS, WARMUP_POOLS: WARMUP_POOLS, CIRCUITS: CIRCUITS, allExercises: allExercises };
})();
