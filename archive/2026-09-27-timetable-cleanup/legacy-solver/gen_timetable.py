import json
import random
import math

def gen_mock():
    random.seed(42)
    depts = [f"D{i}" for i in range(1, 11)]
    dept_coords = {d: (random.randint(0, 1000), random.randint(0, 1000)) for d in depts}
    
    config = {
        "tick_minutes": 30,
        "day_start_time": "08:00",
        "break_start_time": "13:00",
        "break_end_time": "14:00",
        "day_end_time": "16:00",
        "working_days": ["Mon", "Tue", "Wed", "Thu"],
        "min_sessions_per_active_day": 2,
        "walking_speed_m_per_min": 80,
        "max_borrow_distance_m": 1500,
        "time_limit_sec": 60,
        "num_workers": 8,
        "weights": {
            "borrowed_room_dist": 1,
            "consecutive_days_penalty": 10,
            "teacher_gaps": 2,
            "max_daily_ticks_penalty": 5
        }
    }
    
    first = ["Umar", "Ali", "Hamza", "Bilal", "Usman", "Tariq", "Ibrar", "Zubair", "Khalid", "Saad", "Ayesha", "Fatima", "Maryam", "Zainab"]
    last = ["Farooq", "Ahmed", "Khan", "Siddique", "Raza", "Mahmood", "Hussain", "Shah", "Malik", "Iqbal"]
    names = list(set([f"Dr. {f} {l}" for f in first for l in last]))
    random.shuffle(names)
    
    data = {"config": config, "departments": [], "teachers": [], "rooms": [], "batches": [], "sections": [], "courses": []}
    
    for d in depts:
        data["departments"].append({"id": d, "name": f"Dept {d}", "x": dept_coords[d][0], "y": dept_coords[d][1]})
        
        # D10 is starved (only 2 lecture rooms) to force borrowing
        num_lec = 2 if d == "D10" else random.randint(6, 8) 
        num_lab = random.randint(2, 3)
        
        for i in range(num_lec):
            data["rooms"].append({"id": f"R_{d}_Lec{i}", "dept": d, "type": "lecture", "capacity": 60})
        for i in range(num_lab):
            data["rooms"].append({"id": f"R_{d}_Lab{i}", "dept": d, "type": "lab", "capacity": 30})
            
        for i in range(random.randint(10, 17)):
            tid = f"T_{d}_{i}"
            data["teachers"].append({"id": tid, "name": f"{names.pop()} ({d})", "home_dept": d, "max_daily_ticks": 10})
            
        for sem in [1, 3, 5, 7]:
            bid = f"B_{d}_{sem}"
            data["batches"].append({"id": bid, "dept": d, "semester": sem, "active_days": [0, 1, 2, 3]})
            for sec in ["A", "B"]:
                data["sections"].append({"id": f"{bid}_{sec}", "batch_id": bid, "name": sec, "student_count": 25})
                
    course_id = 1
    for b in data["batches"]:
        d = b["dept"]
        dept_teachers = [t["id"] for t in data["teachers"] if t["home_dept"] == d]
        foreign_teachers = [t["id"] for t in data["teachers"] if t["home_dept"] != d]
        
        for i in range(random.randint(3, 5)): # 3-credit lectures
            tid = random.choice(foreign_teachers) if random.random() < 0.1 else random.choice(dept_teachers)
            data["courses"].append({"id": f"C_{course_id}", "name": f"Subj {course_id}", "batch": b["id"], "credit_hours": 3, "teacher": tid, "is_merged": False, "req_room_type": "lecture"})
            course_id += 1
            
        for i in range(random.randint(1, 2)): # 2-credit lectures
            data["courses"].append({"id": f"C_{course_id}", "name": f"Minor {course_id}", "batch": b["id"], "credit_hours": 2, "teacher": random.choice(dept_teachers), "is_merged": True, "req_room_type": "lecture"})
            course_id += 1
            
        for i in range(random.randint(2, 3)): # 1-credit labs
            data["courses"].append({"id": f"C_{course_id}", "name": f"Lab {course_id}", "batch": b["id"], "credit_hours": 1, "teacher": random.choice(dept_teachers), "is_merged": False, "req_room_type": "lab"})
            course_id += 1

    with open('input.json', 'w') as f:
        json.dump(data, f, indent=2)
    print("Mock data generated in input.json")

if __name__ == "__main__":
    gen_mock()