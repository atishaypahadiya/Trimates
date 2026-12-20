// Kerckhoffs fixture. Local only, never deployed.
package main

import (
	"encoding/json"
	"net/http"
)

func main() {
	http.HandleFunc("DELETE /api/orders/{id}", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]string{"deleted": r.PathValue("id")})
	})
	http.ListenAndServe("127.0.0.1:3003", nil)
}
