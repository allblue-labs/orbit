import 'package:flutter/material.dart';

import '../data/owner_repository.dart';
import 'owner_controls.dart';
import 'owner_pmoc_options.dart';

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
              const SizedBox(height: 8),
              Text(
                'Ambiente é cada sala ou área atendida pelo ar-condicionado — '
                'por exemplo «Recepção», «Sala de reunião 2» ou «3º andar — '
                'escritório aberto». Cadastre um por área de uso diferente: o '
                'documento do plano lista os ambientes, e cada medição de '
                'qualidade do ar é registrada em um deles.',
                style: Theme.of(context).textTheme.bodySmall,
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
  final activity = pmocActivityDraft(ownerString(current, 'activity'));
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
        help: 'Ex.: Recepção, Sala de reunião 2.',
      ),
      OwnerFormField(
        'activityChoice',
        'Para que o ambiente é usado',
        initial: activity.choice,
        choices: {
          '': 'Não informado',
          for (final item in pmocEnvironmentActivities) item: item,
          pmocOtherActivity: 'Outro uso',
        },
      ),
      OwnerFormField(
        'activity',
        'Outro uso (se escolheu «Outro uso»)',
        initial: activity.other,
        maxLength: 160,
      ),
      OwnerFormField(
        'fixedOccupants',
        'Pessoas que trabalham ali',
        numeric: true,
        initial: current['fixedOccupants'],
        help: 'Ocupantes fixos: quem fica no ambiente durante o expediente.',
      ),
      OwnerFormField(
        'floatingOccupants',
        'Visitantes ao mesmo tempo',
        numeric: true,
        initial: current['floatingOccupants'],
        help: 'Ocupantes flutuantes: média de clientes ou visitantes no pico.',
      ),
      OwnerFormField(
        'areaM2',
        'Área',
        numeric: true,
        suffixText: 'm²',
        initial: current['areaM2'],
        help: 'Área do piso atendida pelo ar-condicionado.',
      ),
      OwnerFormField(
        'thermalLoadBtuH',
        'Carga térmica',
        numeric: true,
        suffixText: 'BTU/h',
        initial: current['thermalLoadBtuH'],
        help:
            'Está no projeto ou no cálculo de carga térmica. Sem esse dado, '
            'deixe em branco.',
      ),
    ],
    save: (values, _) async {
      final choice = ownerString(values, 'activityChoice') ?? '';
      final other = ownerString(values, 'activity');
      if (choice == pmocOtherActivity && other == null) {
        throw const OwnerInputError('Descreva o uso do ambiente.');
      }
      final activityText = choice == pmocOtherActivity
          ? other
          : (choice.isEmpty ? null : choice);
      final fixed = _occupants(values, 'fixedOccupants');
      final floating = _occupants(values, 'floatingOccupants');
      final area = _measurement(values, 'areaM2');
      final load = _measurement(values, 'thermalLoadBtuH');
      result = {
        // A identidade é do servidor: reenviada para que corrigir o nome não
        // desligue as medições já registradas neste ambiente.
        if (current['id'] case final String id) 'id': id,
        'name': values['name'],
        if (activityText != null) 'activity': activityText,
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
