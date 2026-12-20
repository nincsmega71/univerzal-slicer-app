# Orca alapértékek: ahol a referencia CONFIG_BLOCK-ok mind egyeznek, és egyik feloldott profil sem állítja be
import json,sys
P=json.load(open(sys.argv[1]))
refs=[json.load(open(f)) for f in sys.argv[3:]]
profil_kulcsok=set(P['gep'])
for d in list(P['folyamatok'].values())+list(P['szalak'].values()): profil_kulcsok|=set(d)
# projekt-szintű (felhasználói) választások: ezek nem alapértékek
PROJEKT={'brim_type','brim_width','enable_support','support_type','filament_colour','extruder_colour','wipe_tower_x','wipe_tower_y','flush_volumes_matrix','flush_volumes_vector','different_settings_to_system','inherits_group','filament_settings_id','print_settings_id','printer_settings_id','curr_bed_type','filament_map','filament_ids','default_filament_colour','filament_self_index','plate_name'}
alap={}
for k,v in refs[0].items():
    if k in profil_kulcsok or k in PROJEKT: continue
    if all(k in r and r[k]==v for r in refs): alap[k]=v
alap['flush_multiplier']='1'
alap['curr_bed_type']='Textured PEI Plate'
P['alap']=alap
json.dump(P,open(sys.argv[2],'w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
print('alapérték kulcsok:',len(alap))
