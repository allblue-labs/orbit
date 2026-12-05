import 'package:flutter/material.dart';

import '../data/owner_repository.dart';
import 'owner_controls.dart';

OwnerRow pmocEnvironmentSelection(List<OwnerRow> environments) => {
  'name': switch (environments.length) {
    0 => 'Nenhum ambiente',
    1 => '1 ambiente',
    final count => '$count ambientes',
  },
  'items': environments,
};

Future<({OwnerRow? value})?> ownerPmocEnvironments(
  BuildContext context,
  OwnerRow selection,
) async {
  final environments = ownerRows(selection['items']);
  final selected = await showModalBottomSheet<OwnerRow>(
    context: context,
    useSafeArea: true,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (sheet) => StatefulBuilder(
      builder: (context, update) => FractionallySizedBox(
        heightFactor: 0.72,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Ambientes climatizados',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 12),
              Expanded(
                child: ListView(
                  children: [
                    for (final (index, row) in environments.indexed)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(ownerText(row)),
                        subtitle: ownerString(row, 'activity') == null
                            ? null
                            : Text(ownerString(row, 'activity')!),
                        onTap: () async {
                          final edited = await _editEnvironment(context, row);
                          if (edited != null && context.mounted) {
                            update(() => environments[index] = edited);
                          }
                        },
                        trailing: IconButton(
                          tooltip: 'Remover ${ownerText(row)}',
                          icon: const Icon(Icons.delete_outline),
                          onPressed: () =>
                              update(() => environments.removeAt(index)),
                        ),
                      ),
                    if (environments.length < 100)
                      OutlinedButton.icon(
                        icon: const Icon(Icons.add),
                        label: const Text('Adicionar ambiente'),
                        onPressed: () async {
                          final added = await _editEnvironment(context, {});
                          if (added != null && context.mounted) {
                            update(() => environments.add(added));
                          }
                        },
                      ),
                  ],
                ),
              ),
              SafeArea(
                top: false,
                child: Row(
                  children: [
                    Expanded(
                      child: TextButton(
                        onPressed: () => Navigator.pop(sheet),
                        child: const Text('Cancelar'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: FilledButton(
                        onPressed: () => Navigator.pop(
                          sheet,
                          pmocEnvironmentSelection(environments),
                        ),
                        child: const Text('Aplicar'),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );
  return selected == null ? null : (value: selected);
}

Future<OwnerRow?> _editEnvironment(
  BuildContext context,
  OwnerRow current,
) async {
  OwnerRow? result;
  final saved = await ownerForm(
    context,
    title: current.isEmpty ? 'Novo ambiente climatizado' : 'Editar ambiente',
    fields: [
      OwnerFormField(
        'name',
        'Nome do ambiente',
        required: true,
        initial: current['name'],
        maxLength: 160,
      ),
      OwnerFormField(
        'activity',
        'Atividade no ambiente',
        initial: current['activity'],
        maxLength: 160,
      ),
      OwnerFormField(
        'fixedOccupants',
        'Ocupantes fixos',
        numeric: true,
        initial: current['fixedOccupants'],
      ),
      OwnerFormField(
        'floatingOccupants',
        'Ocupantes flutuantes',
        numeric: true,
        initial: current['floatingOccupants'],
      ),
      OwnerFormField(
        'areaM2',
        'Área climatizada (m²)',
        numeric: true,
        initial: current['areaM2'],
      ),
      OwnerFormField(
        'thermalLoadBtuH',
        'Carga térmica (BTU/h)',
        numeric: true,
        initial: current['thermalLoadBtuH'],
      ),
    ],
    save: (values, _) async {
      final fixed = _occupants(values, 'fixedOccupants');
      final floating = _occupants(values, 'floatingOccupants');
      final area = _measurement(values, 'areaM2');
      final load = _measurement(values, 'thermalLoadBtuH');
      result = {
        // A identidade é do servidor: reenviada para que corrigir o nome não
        // desligue as medições já registradas neste ambiente.
        if (current['id'] case final String id) 'id': id,
        'name': values['name'],
        if (values['activity'] != null) 'activity': values['activity'],
        if (fixed != null) 'fixedOccupants': fixed,
        if (floating != null) 'floatingOccupants': floating,
        if (area != null) 'areaM2': area,
        if (load != null) 'thermalLoadBtuH': load,
      };
    },
  );
  return saved ? result : null;
}

int? _occupants(OwnerRow values, String key) {
  final text = ownerString(values, key);
  if (text == null) return null;
  final result = int.tryParse(text);
  if (result == null || result < 0) {
    throw const OwnerInputError(
      'Informe o número de ocupantes como um inteiro a partir de zero.',
    );
  }
  return result;
}

double? _measurement(OwnerRow values, String key) {
  final text = ownerString(values, key);
  if (text == null) return null;
  final result = double.tryParse(text.replaceAll(',', '.'));
  if (result == null || !result.isFinite || result < 0.01) {
    throw const OwnerInputError(
      'Informe a área e a carga térmica com valores a partir de 0,01.',
    );
  }
  return result;
}
