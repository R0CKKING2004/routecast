import unittest
from app import risk,plan,samples,score,forecasts
from unittest.mock import patch

def key(winds, duration=1):
    points=[dict(mi=i*10,weather=[w,0,0],hours=[]) for i,w in enumerate(winds)]
    return score(dict(points=points,duration=duration),0)

class Acceptance(unittest.TestCase):
    @patch('app.met_hours')
    def test_backup_window(self,source):
        from app import fallback
        source.return_value={3600*i:[i,0,0] for i in range(49)}
        points=[dict(pos=[1,2],eta=i) for i in (0,5)]
        fallback(points,0)
        source.assert_called_once()
        self.assertEqual(points[1]['weather'][0],5)
        self.assertEqual(len(points[0]['hours']),49)
        del source.return_value[3600]
        with self.assertRaises(ValueError): fallback(points,0)

    @patch("app.sleep")
    @patch("app.urlopen")
    def test_weather_unavailable(self,opener,pause):
        from app import api,ProviderError
        opener.side_effect=TimeoutError()
        with self.assertRaisesRegex(ProviderError,"Weather service"):
            api("https://api.open-meteo.com/v1/forecast")
        self.assertEqual(opener.call_count,2)

    @patch("app.api")
    def test_backup(self,provider):
        from app import ProviderError
        provider.side_effect=[ProviderError("Routing"),ProviderError("Backup")]
        with self.assertRaisesRegex(ProviderError,"Backup"):
            plan(dict(step=25,start=0,load=1000,origin="A",destination="B",originPos="13,80",destinationPos="11,77"))
        self.assertIn("routing.openstreetmap.de",provider.call_args.args[0])

    def test_load_edges(self):
        for lb,expected in [(0,[2,3]),(30000,[2,3]),(30001,[2,4]),(40000,[2,4]),(40001,[3,4])]:
            self.assertEqual([risk(w,0,0,lb) for w in [24.99,25,34.99,35,44.99,45,54.99,55]],
                             [0,1,1,expected[0],expected[0],expected[1],expected[1],4])
    def test_worst_condition(self):
        self.assertEqual(risk(20,.3,2,0),3)
        self.assertEqual(risk(45,1.01,0,0),4)
    def test_blocked(self):
        self.assertLess(key([45,45],9),key([0,55]))
    def test_severe_first(self):
        self.assertLess(key([35,35,35],8),key([45,0,0]))
    def test_high_second(self):
        self.assertLess(key([25]*5,8),key([35,0,0,0,0]))
    def test_average_third(self):
        self.assertLess(key([0,0],9),key([25,25]))
    def test_time_last(self):
        self.assertLess(key([0,0],1),key([0,0],2))
    def test_road_time(self):
        ps=list(samples([[0,0],[1,0],[2,0]],20,10,[{'annotation':{'distance':[10,10],'duration':[3,1]}}]))
        self.assertEqual([p['fraction'] for p in ps],[0,.75,1])
    def test_spacing(self):
        for interval in [10,25,50]:
            for route in plan(dict(step=interval,start=0,load=45000,demo='1'))['routes']:
                self.assertEqual([p['mi'] for p in route['points']],[*range(0,route['distance'],interval),route['distance']])
    @patch('app.api')
    def test_weather_clock(self,api):
        h=dict(time=[3600*i for i in range(60)],wind_speed_10m=list(range(60)),rain=[0]*60,snowfall=[0]*60)
        api.return_value={'hourly':h}
        p=dict(pos=[0,0],eta=2.8)
        forecasts([p],3600)
        self.assertEqual(p['weather'][0],4)
        self.assertEqual([v[0] for v in p['hours']],list(range(1,50)))
        other=dict(pos=[0,0],eta=5)
        forecasts([p,other],3600)
        self.assertEqual(other['weather'][0],6)
        api.assert_called_once()
        with self.assertRaises(ValueError): forecasts([p],3600*20)

class Routing(unittest.TestCase):
    def test_wind(self):
        self.assertEqual([risk(w,0,0,30000) for w in (24,25,35,45,55)],list(range(5)))
    def test_load(self):
        self.assertEqual(risk(45,0,0,30001),4)
        self.assertEqual(risk(35,0,0,40001),3)
        self.assertEqual(risk(35,0,0,40000),2)
    def test_precipitation(self):
        self.assertEqual([risk(0,r,0,0) for r in (0,.1,.25,.5,1,1.01)],[0,1,2,3,3,4])
        self.assertEqual([risk(0,0,s,0) for s in (0,.5,1,2,3,4)],[0,1,2,3,3,4])
    def test_trip(self):
        for step in (10,25,50):
            routes=plan(dict(step=step,start=0,load=32000,demo="1"))["routes"]
            self.assertEqual([r["peak"] for r in routes],[1,2,4])
            for r in routes:
                self.assertAlmostEqual(sum(r["miles"]),r["distance"])
                self.assertAlmostEqual(r["points"][-1]["eta"],r["duration"])
                self.assertEqual(len(r["points"][0]["heat"]),49)
