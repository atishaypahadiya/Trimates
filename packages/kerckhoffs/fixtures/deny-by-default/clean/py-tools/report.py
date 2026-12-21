# Kerckhoffs fixture. Local only, never deployed.
import pandas as pd

print(pd.read_csv("orders.csv").total_cents.sum())
