require "io/console"
u = User.find_by!(email: ENV.fetch("EMAIL"))
print "Clave nueva para #{u.name} (oculta; 6+ caracteres con mayúscula, minúscula, número y símbolo): "
p1 = STDIN.noecho(&:gets).to_s.chomp; puts
print "Repite la clave: "
p2 = STDIN.noecho(&:gets).to_s.chomp; puts
abort "No coinciden. No se cambió nada." unless p1 == p2 && !p1.empty?
u.password = u.password_confirmation = p1
u.confirm unless u.confirmed?
u.save!
puts "Listo: clave fijada y cuenta confirmada para #{u.email}."
